import * as React from 'react';
import { cn } from '@/lib/utils';

function Textarea({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'flex min-h-[64px] w-full rounded-[var(--radius)] border border-input bg-surface px-2.5 py-1.5 text-xs text-foreground placeholder:text-subtle focus-visible:outline-1.5 focus-visible:outline-offset-[-1px] focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
