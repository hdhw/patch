import { cva } from 'class-variance-authority';

// Separate from the component so server pages can style a link as a button.
export const button = cva('inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border font-medium transition-colors disabled:opacity-55', {
  variants: {
    variant: {
      primary: 'border-transparent bg-accent text-white hover:bg-accent-hover active:brightness-90',
      secondary: 'border-line-strong bg-panel text-ink hover:bg-raised active:brightness-95',
      ghost: 'border-transparent text-muted hover:bg-raised hover:text-ink active:brightness-95',
      danger: 'border-line-strong bg-panel text-critical hover:border-critical active:brightness-95',
    },
    size: { sm: 'h-7 px-2.5 text-xs', md: 'h-8 px-3 text-ui', lg: 'h-11 px-5 text-[0.9375rem]', icon: 'size-8' },
  },
  defaultVariants: { variant: 'secondary', size: 'md' },
});
