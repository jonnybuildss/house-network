import * as React from 'react';
import { cn } from '@/lib/utils';

function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      className={cn(
        'flex h-8 w-full min-w-0 rounded-[var(--radius)] border border-input bg-surface px-2.5 py-1 text-xs text-foreground placeholder:text-subtle focus-visible:outline-1.5 focus-visible:outline-offset-[-1px] focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 file:border-0 file:bg-transparent file:text-xs file:font-medium',
        className,
      )}
      {...props}
    />
  );
}

export { Input };
