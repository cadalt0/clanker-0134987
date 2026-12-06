import * as React from 'react';
import { cn } from '@/lib/utils';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn('h-10 w-full rounded-lg border border-border bg-bg px-3 text-sm text-fg placeholder:text-subtle transition-colors focus:border-border-strong focus:outline-none disabled:opacity-50 aria-[invalid=true]:border-bad/60', className)} {...p} />
));
Input.displayName = 'Input';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn('w-full rounded-lg border border-border bg-bg px-3 py-2 font-mono text-[12px] text-fg placeholder:text-subtle focus:border-border-strong focus:outline-none', className)} {...p} />
));
Textarea.displayName = 'Textarea';

export const Label = ({ className, ...p }: React.LabelHTMLAttributes<HTMLLabelElement>) => (
  <label className={cn('mb-1.5 block text-[13px] font-medium text-muted', className)} {...p} />
);
export const FieldError = ({ children }: { children?: React.ReactNode }) => (children ? <p role="alert" className="mt-1.5 text-[12px] text-bad">{children}</p> : null);
