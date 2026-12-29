'use client';

import * as React from 'react';
import { CalendarClock } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RANGE_LABELS, RANGE_OPTIONS } from '@/lib/hooks';
import { cn } from '@/lib/utils';

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Time range selector with a custom-range dialog. */
export function RangePicker({
  range,
  onChange,
  onCustom,
  className,
}: {
  range: string;
  onChange: (range: string) => void;
  onCustom: (fromIso: string, toIso: string) => void;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [from, setFrom] = React.useState(() => toLocalInput(new Date(Date.now() - 6 * 3600_000)));
  const [to, setTo] = React.useState(() => toLocalInput(new Date()));

  const handleSelect = (v: string) => {
    if (v === 'custom') {
      setOpen(true);
      return;
    }
    onChange(v);
  };

  const applyCustom = () => {
    const f = new Date(from);
    const t = new Date(to);
    if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) {
      toast.error('Enter valid start and end times');
      return;
    }
    if (t <= f) {
      toast.error('The end time must be after the start time');
      return;
    }
    if (t.getTime() - f.getTime() > 370 * 86400_000) {
      toast.error('Custom ranges cannot exceed 370 days');
      return;
    }
    onCustom(f.toISOString(), t.toISOString());
    setOpen(false);
  };

  return (
    <>
      <Select value={range === 'custom' ? 'custom' : range} onValueChange={handleSelect}>
        <SelectTrigger className={cn('h-7 w-[150px] text-[11px]', className)} aria-label="Time range">
          <span className="flex items-center gap-1.5">
            <CalendarClock className="size-3.5 text-subtle" />
            <SelectValue>{RANGE_LABELS[range] ?? range}</SelectValue>
          </span>
        </SelectTrigger>
        <SelectContent>
          {RANGE_OPTIONS.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Custom time range</DialogTitle>
            <DialogDescription>Choose a start and end time. Ranges can span up to 370 days.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="range-from">From</Label>
            <Input id="range-from" type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Label htmlFor="range-to">To</Label>
            <Input id="range-to" type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <DialogFooter>
            {range === 'custom' ? (
              <Button variant="ghost" size="sm" onClick={() => { onChange('15m'); setOpen(false); }}>
                Use last 15 minutes
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={applyCustom}>
              Apply range
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
