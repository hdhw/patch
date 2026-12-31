import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';

const str = (b: Buffer) => b.toString('utf8').replace(/\0[\s\S]*$/, '');

/** Collects wanted regular files from a .tar.gz stream. `maxBytes` caps the unpacked size, which bounds a compression bomb. */
export async function readTarball(body: ReadableStream<Uint8Array>, want: (path: string, size: number) => boolean, maxBytes: number) {
  const files = new Map<string, Buffer>();
  let buf: Buffer = Buffer.alloc(0), total = 0, longPath: string | null = null;
  let current: { type: string; path: string; size: number; padded: number } | null = null;
  const parts: Buffer[] = [];
  let have = 0;

  const gunzip = createGunzip();
  const source = Readable.fromWeb(body as never);
  source.on('error', (e) => gunzip.destroy(e));
  for await (const data of source.pipe(gunzip) as AsyncIterable<Buffer>) {
    total += data.length;
    if (total > maxBytes) throw new Error(`Repository archive is larger than ${Math.round(maxBytes / 1e6)} MB unpacked`);
    buf = buf.length ? Buffer.concat([buf, data]) : data;
    for (;;) {
      if (!current) {
        if (buf.length < 512) break;
        const h = buf.subarray(0, 512);
        buf = buf.subarray(512);
        if (h.every((b) => b === 0)) continue;
        const size = parseInt(str(h.subarray(124, 136)).trim() || '0', 8);
        const prefix = str(h.subarray(345, 500));
        current = { type: String.fromCharCode(h[156]!), path: longPath ?? (prefix ? `${prefix}/` : '') + str(h.subarray(0, 100)), size, padded: Math.ceil(size / 512) * 512 };
        if (current.type !== 'x' && current.type !== 'g') longPath = null;
        // The archive has one top-level directory named after the commit.
        const inner = current.path.slice(current.path.indexOf('/') + 1);
        const keep = current.type === 'x' || ((current.type === '0' || current.type === '\0') && !!inner && want(inner, size));
        current.path = keep ? inner : '';
        if (current.type === 'x') current.path = 'x';
      }
      const take = Math.min(buf.length, current.padded - have);
      if (current.path) parts.push(buf.subarray(0, take));
      have += take;
      buf = buf.subarray(take);
      if (have < current.padded) break;
      if (current.path) {
        const content = Buffer.concat(parts).subarray(0, current.size);
        if (current.type === 'x') longPath = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(content.toString('utf8'))?.[1] ?? null;
        else files.set(current.path, content);
      }
      parts.length = 0;
      have = 0;
      current = null;
    }
  }
  return files;
}
