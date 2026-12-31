import { lookup as dnsLookup } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, prefix, 'ipv4');
// Only global unicast (2000::/3) is allowed for IPv6; the ranges below are carve-outs inside it that embed or tunnel IPv4.
for (const [net, prefix] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16]] as const) blocked.addSubnet(net, prefix, 'ipv6');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(ip: string) {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family === 6) return globalV6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');
  return false;
}

export class BlockedAddressError extends Error {
  constructor(host: string) {
    super(`${host} resolves to a private or reserved address`);
  }
}

// Checked at connect time, so a DNS answer that changes after validation cannot slip through.
const guardedLookup: LookupFunction = (hostname, options, cb) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return cb(err, '', 0);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) return cb(new BlockedAddressError(hostname), '', 0);
    if (options.all) return cb(null, addresses);
    cb(null, addresses[0]!.address, addresses[0]!.family);
  });
};

// Model responses can take minutes before the first byte.
const timeouts = { headersTimeout: 600_000, bodyTimeout: 600_000 };
const guarded = new Agent({ ...timeouts, connect: { lookup: guardedLookup, timeout: 10_000 } });
const open = new Agent({ ...timeouts, connect: { timeout: 10_000 } });

export interface SafeFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  allowPrivateNetwork?: boolean;
}

/** Fetch for URLs that users can influence. Refuses private addresses and never follows redirects. */
export async function safeFetch(url: string, { allowPrivateNetwork = false, ...init }: SafeFetchInit = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http and https URLs are allowed');
  if (u.username || u.password) throw new Error('Credentials are not allowed in the URL');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  // Literal addresses skip DNS, so they need their own check.
  if (!allowPrivateNetwork && isIP(host) && !isPublicAddress(host)) throw new BlockedAddressError(host);
  try {
    return await undiciFetch(url, { ...init, redirect: 'error', dispatcher: allowPrivateNetwork ? open : guarded });
  } catch (e) {
    const cause = (e as Error).cause;
    throw cause instanceof Error ? cause : e;
  }
}
