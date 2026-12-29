'use client';

import * as React from 'react';
import * as SwitchPrimitives from '@radix-ui/react-switch';
import { cn } from '@/lib/utils';

function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitives.Root>) {
  return (
    <SwitchPrimitives.Root
      className={cn(
        'peer inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full border border-border transition-colors focus-visible:outline-1.5 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary/60 data-[state=checked]:bg-primary/80 data-[state=unchecked]:bg-elevated',
        className,
      )}
      {...props}
    >
      <SwitchPrimitives.Thumb className="pointer-events-none block size-3 rounded-full bg-foreground shadow-none transition-transform data-[state=checked]:translate-x-[13px] data-[state=checked]:bg-primary-foreground data-[state=unchecked]:translate-x-[2px]" />
    </SwitchPrimitives.Root>
  );
}

export { Switch };
