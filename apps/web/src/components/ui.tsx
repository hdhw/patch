'use client';
import type { VariantProps } from 'class-variance-authority';
import { ChevronDown, X } from 'lucide-react';
import Link from 'next/link';
import { AlertDialog, Dialog as D, DropdownMenu as M, Slot, Switch as S } from 'radix-ui';
import { type ComponentProps, type ReactNode, useId, useState } from 'react';
import { button } from '@/lib/button';
import { cn } from '@/lib/cn';
import { ago } from '@/lib/format';

type ButtonProps = ComponentProps<'button'> & VariantProps<typeof button> & { asChild?: boolean; busy?: boolean };
export function Button({ variant, size, asChild, busy, className, disabled, children, ...p }: ButtonProps) {
  const C = asChild ? Slot.Root : 'button';
  return <C {...(asChild ? {} : { type: p.type ?? 'button', disabled: disabled || busy, 'aria-busy': busy || undefined })} {...p} className={cn(button({ variant, size }), busy && 'animate-wait', className)}>{children}</C>;
}

const field = 'w-full rounded-md border border-line-strong bg-panel px-2.5 text-ui text-ink placeholder:text-faint hover:border-faint disabled:opacity-60 aria-invalid:border-critical';
export const Input = ({ className, ...p }: ComponentProps<'input'>) => <input {...p} className={cn(field, 'h-8', className)} />;
export const Textarea = ({ className, ...p }: ComponentProps<'textarea'>) => <textarea {...p} className={cn(field, 'min-h-20 py-2', className)} />;
export const Select = ({ className, children, ...p }: ComponentProps<'select'>) => (
  <span className={cn('relative inline-flex', className)}>
    <select {...p} className={cn(field, 'h-8 appearance-none pr-7')}>{children}</select>
    <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-faint" aria-hidden="true" />
  </span>
);
export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: (p: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode }) {
  const id = useId(), note = error ?? hint;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="w-fit font-medium">{label}</label>
      {children({ id, ...(note ? { 'aria-describedby': `${id}-note` } : {}), ...(error ? { 'aria-invalid': true as const } : {}) })}
      {note && <p id={`${id}-note`} className={cn('text-xs', error ? 'text-critical' : 'text-muted')}>{note}</p>}
    </div>
  );
}
export function Toggle({ label, hint, ...p }: { label: string; hint?: ReactNode; checked: boolean; onCheckedChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-6">
      <div><label htmlFor={id} className="font-medium">{label}</label>{hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}</div>
      <S.Root id={id} {...p} className="tap group inline-flex shrink-0 items-center disabled:opacity-55">
        <span className="flex h-5 w-9 items-center rounded-full border border-line-strong bg-raised px-0.5 transition-colors group-data-[state=checked]:border-accent group-data-[state=checked]:bg-accent">
          <S.Thumb className="block size-3.5 rounded-full bg-muted transition-transform data-[state=checked]:translate-x-4 data-[state=checked]:bg-white" />
        </span>
      </S.Root>
    </div>
  );
}

const overlay = 'fixed inset-0 z-50 bg-[#000]/60';
const sheet = 'fixed left-1/2 top-[12vh] z-50 max-h-[80vh] w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 overflow-y-auto rounded-lg border border-line-strong bg-panel p-5 shadow-[0_16px_48px_rgb(0_0_0/0.4)]';
export function Dialog({ trigger, title, description, children, open, onOpenChange, className }: { trigger?: ReactNode; title: string; description?: ReactNode; children: ReactNode; open?: boolean; onOpenChange?: (o: boolean) => void; className?: string }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <D.Trigger asChild>{trigger}</D.Trigger>}
      <D.Portal>
        <D.Overlay className={overlay} />
        <D.Content className={cn(sheet, className)} {...(description ? {} : { 'aria-describedby': undefined })}>
          <div className="mb-4 flex items-start justify-between gap-4">
            <div><D.Title className="text-[0.9375rem] font-semibold">{title}</D.Title>{description && <D.Description className="mt-1 text-muted">{description}</D.Description>}</div>
            <D.Close asChild><Button variant="ghost" size="icon" className="-mr-1.5 -mt-1.5" aria-label="Close"><X className="size-4" aria-hidden="true" /></Button></D.Close>
          </div>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
/** For changes that delete data or reach GitHub. `onConfirm` returns false to keep the dialog open. */
export function Confirm({ trigger, title, children, action, onConfirm, danger = true }: { trigger: ReactNode; title: string; children: ReactNode; action: string; onConfirm: () => Promise<boolean>; danger?: boolean }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  return (
    <AlertDialog.Root open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={overlay} />
        <AlertDialog.Content className={sheet}>
          <AlertDialog.Title className="text-[0.9375rem] font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description asChild><div className="mt-2 grid gap-2 text-muted">{children}</div></AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel asChild><Button disabled={busy}>Cancel</Button></AlertDialog.Cancel>
            <Button variant={danger ? 'danger' : 'primary'} busy={busy} onClick={async () => { setBusy(true); const ok = await onConfirm(); setBusy(false); if (ok) setOpen(false); }}>{action}</Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export const Menu = ({ trigger, children, align = 'end' }: { trigger: ReactNode; children: ReactNode; align?: 'start' | 'end' }) => (
  <M.Root>
    <M.Trigger asChild>{trigger}</M.Trigger>
    <M.Portal><M.Content align={align} sideOffset={4} className="z-50 max-h-[70vh] min-w-48 overflow-y-auto rounded-md border border-line-strong bg-panel p-1 shadow-[0_8px_24px_rgb(0_0_0/0.35)]">{children}</M.Content></M.Portal>
  </M.Root>
);
export const MenuItem = ({ className, ...p }: ComponentProps<typeof M.Item>) => <M.Item {...p} className={cn('tap flex items-center gap-2 rounded-sm px-2 py-1.5 text-ui outline-none data-[highlighted]:bg-raised data-[disabled]:opacity-50', className)} />;
export const MenuLabel = ({ children }: { children: ReactNode }) => <M.Label className="px-2 py-1.5 text-xs text-faint">{children}</M.Label>;
export const MenuLine = () => <M.Separator className="my-1 h-px bg-line" />;

export const Badge = ({ className, ...p }: ComponentProps<'span'>) => <span {...p} className={cn('inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-sm border border-line px-1.5 text-xs text-muted', className)} />;
export const Avatar = ({ src, name, className = 'size-5' }: { src?: string | null; name: string; className?: string }) => {
  const [broken, setBroken] = useState(false);
  return src && !broken
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={src} alt="" width={40} height={40} onError={() => setBroken(true)} className={cn('shrink-0 rounded-sm bg-raised', className)} />
    : <span aria-hidden="true" className={cn('inline-flex shrink-0 items-center justify-center rounded-sm bg-raised text-[0.625rem] font-semibold uppercase text-muted', className)}>{name.slice(0, 2)}</span>;
};
export const Time = ({ at }: { at: string | null }) => (at ? <time dateTime={at} title={new Date(at).toLocaleString()} suppressHydrationWarning className="whitespace-nowrap">{ago(at)}</time> : <span>never</span>);

export const Page = ({ title, description, actions, children, wide }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean }) => (
  <div className={cn('mx-auto w-full px-4 pb-16 pt-6 sm:px-8', wide ? 'max-w-none' : 'max-w-6xl')}>
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0"><h1 className="text-xl font-semibold tracking-tight">{title}</h1>{description && <p className="mt-1 max-w-2xl text-muted">{description}</p>}</div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
    {children}
  </div>
);
export const Section = ({ title, hint, actions, children, className }: { title: string; hint?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={cn('mt-9 first:mt-0', className)}>
    <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-2"><div><h2 className="text-[0.9375rem] font-semibold">{title}</h2>{hint && <p className="mt-0.5 max-w-2xl text-muted">{hint}</p>}</div>{actions}</div>
    {children}
  </section>
);
export const Panel = ({ className, ...p }: ComponentProps<'div'>) => <div {...p} className={cn('rounded-md border border-line bg-panel', className)} />;

/** Why it is empty, and the one action that fills it. */
export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => (
  <div className="rounded-md border border-dashed border-line-strong px-6 py-10 text-center"><p className="font-medium">{title}</p>{children && <div className="mx-auto mt-1 max-w-md text-muted">{children}</div>}{action && <div className="mt-4 flex justify-center gap-2">{action}</div>}</div>
);
export const Failed = ({ error, retry }: { error: Error; retry?: () => void }) => (
  <div role="alert" className="rounded-md border border-line-strong px-6 py-10 text-center"><p className="font-medium text-critical">This did not load</p><p className="mt-1 text-muted">{error.message}</p>{retry && <Button className="mt-4" onClick={retry}>Load again</Button>}</div>
);
export const Loading = ({ rows = 5, what }: { rows?: number; what: string }) => (
  <div role="status" className="grid gap-2"><span className="sr-only">Loading {what}</span>{Array.from({ length: rows }, (_, i) => <div key={i} className="h-11 animate-wait rounded-md bg-raised" />)}</div>
);
/** Loading, failed, empty and loaded in one place, so no page forgets a state. */
export function State<T>({ data, error, mutate, what, rows, children }: { data: T | undefined; error: Error | undefined; mutate?: () => unknown; what: string; rows?: number; children: (data: T) => ReactNode }) {
  if (data !== undefined) return <>{children(data)}</>;
  return error ? <Failed error={error} retry={mutate && (() => void mutate())} /> : <Loading what={what} rows={rows} />;
}

/** Lets the keyboard scroll a box, but only adds a tab stop when there is something to scroll. */
export const scrollable = (el: HTMLElement | null) => { if (el) el.scrollWidth > el.clientWidth ? (el.tabIndex = 0) : el.removeAttribute('tabindex'); };
export const ScrollTable = ({ children }: { children?: ReactNode }) => <div ref={scrollable} className="relative overflow-x-auto"><table>{children}</table></div>;

export const Table = ({ head, children, className }: { head: (string | { label: string; right?: boolean; hide?: boolean })[]; children: ReactNode; className?: string }) => (
  <div ref={scrollable} className={cn('relative overflow-x-auto rounded-md border border-line bg-panel', className)}>
    <table className="w-full border-collapse text-left">
      <thead><tr className="border-b border-line text-xs text-faint">{head.map((h) => { const c = typeof h === 'string' ? { label: h } : h; return <th key={c.label} scope="col" className={cn('whitespace-nowrap px-3 py-2 font-medium', 'right' in c && c.right && 'text-right')}>{'hide' in c && c.hide ? <span className="sr-only">{c.label}</span> : c.label}</th>; })}</tr></thead>
      <tbody className="[&>tr:last-child]:border-0 [&>tr]:border-b">{children}</tbody>
    </table>
  </div>
);
export const Cell = ({ right, className, ...p }: ComponentProps<'td'> & { right?: boolean }) => <td {...p} className={cn('px-3 py-2.5 align-middle', right && 'text-right tabular-nums', className)} />;

export const Pager = ({ page, hasMore, onPage }: { page: number; hasMore: boolean; onPage: (p: number) => void }) => (page > 1 || hasMore) && (
  <nav aria-label="Pages" className="mt-3 flex items-center justify-end gap-2 text-muted"><span className="mr-1">Page {page}</span><Button size="sm" disabled={page === 1} onClick={() => onPage(page - 1)}>Newer</Button><Button size="sm" disabled={!hasMore} onClick={() => onPage(page + 1)}>Older</Button></nav>
);
export const Segments = <T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) => (
  <div role="group" aria-label={label} className="relative inline-flex max-w-full overflow-x-auto rounded-md border border-line-strong bg-panel p-0.5">
    {options.map((o) => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)} className={cn('h-[1.625rem] whitespace-nowrap rounded-sm px-2.5 text-xs font-medium text-muted hover:text-ink', o.value === value && 'bg-raised text-ink')}>{o.label}</button>)}
  </div>
);
export const TextLink = ({ className, ...p }: ComponentProps<typeof Link>) => <Link {...p} className={cn('text-accent-ink underline decoration-current/35 underline-offset-3 hover:decoration-current', className)} />;
