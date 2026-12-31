/** Three lines of code, the middle one patched. The patch is wider than the gap it covers. */
export const Mark = ({ className = 'size-5' }: { className?: string }) => (
  <svg viewBox="4 5 26 22" className={className} aria-hidden="true">
    <path fill="currentColor" d="M6 7h20v4H6zM6 21h20v4H6zM6 14h6v4H6z" />
    <path fill="var(--accent-ink)" d="M14.5 12.8H28v6.4H14.5z" />
  </svg>
);
export const Logo = () => <span className="inline-flex items-center gap-2 text-[1.0625rem] font-semibold tracking-tight text-ink"><Mark />Patch</span>;
