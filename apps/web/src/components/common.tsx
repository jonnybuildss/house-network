'use client';

import * as React from 'react';
import { AlertTriangle, Check, Copy, Info, RefreshCw, CircleSlash, Inbox, LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Hint } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { capabilityLabel, humanize, severityTone, statusTone, type Tone } from '@/lib/format';
import type { Capability } from '@/lib/types';

/** Root wrapper for every page: fills the content area without page scrolling. */
export function Page({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('flex h-full min-h-0 flex-col gap-2.5', className)}>{children}</div>;
}

/** Compact page heading row with actions. */
export function PageBar({ title, description, children }: { title: string; description?: string; children?: React.ReactNode }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h1 className="text-sm font-semibold tracking-tight text-foreground">{title}</h1>
        {description ? <p className="line-clamp-1 text-[11px] text-subtle">{description}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-1.5">{children}</div> : null}
    </div>
  );
}

export function Panel({
  title,
  icon: Icon,
  actions,
  children,
  className,
  bodyClassName,
  footer,
}: {
  title?: React.ReactNode;
  icon?: LucideIcon;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  footer?: React.ReactNode;
}) {
  return (
    <section className={cn('flex min-h-0 min-w-0 flex-col rounded-[var(--radius)] border border-border bg-card', className)}>
      {title !== undefined && (
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3 py-1.5">
          <h2 className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
            {Icon ? <Icon className="size-3.5 shrink-0 text-primary" /> : null}
            <span className="truncate">{title}</span>
          </h2>
          {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
        </header>
      )}
      <div className={cn('min-h-0 min-w-0 flex-1 p-3', bodyClassName)}>{children}</div>
      {footer ? <footer className="flex shrink-0 items-center gap-2 border-t border-border/70 px-3 py-1.5 text-[11px] text-subtle">{footer}</footer> : null}
    </section>
  );
}

export function Metric({
  label,
  value,
  sub,
  icon: Icon,
  tone = 'default',
  hint,
  className,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  icon?: LucideIcon;
  tone?: Tone;
  hint?: string;
  className?: string;
}) {
  const toneText: Record<Tone, string> = {
    default: 'text-foreground',
    success: 'text-success',
    warning: 'text-warning',
    destructive: 'text-destructive',
    info: 'text-info',
    secondary: 'text-muted-foreground',
  };
  return (
    <div className={cn('flex min-h-0 min-w-0 flex-col justify-between gap-1 rounded-[var(--radius)] border border-border bg-card px-2.5 py-2', className)}>
      <div className="flex items-center justify-between gap-1">
        <span className="hn-label truncate">{label}</span>
        {Icon ? <Icon className={cn('size-3.5 shrink-0', tone === 'default' ? 'text-subtle' : toneText[tone])} /> : null}
      </div>
      <div className={cn('truncate font-technical text-[17px] font-semibold leading-tight', toneText[tone])} title={typeof value === 'string' ? value : undefined}>
        {value}
      </div>
      <div className="flex min-w-0 items-center gap-1 text-[10px] text-subtle">
        <span className="truncate">{sub ?? ''}</span>
        {hint ? (
          <Hint label={hint}>
            <Info className="size-3 shrink-0 cursor-help" />
          </Hint>
        ) : null}
      </div>
    </div>
  );
}

export function StatusDot({ tone = 'secondary', pulse = false, className }: { tone?: Tone; pulse?: boolean; className?: string }) {
  const bg: Record<Tone, string> = {
    default: 'bg-primary',
    success: 'bg-success',
    warning: 'bg-warning',
    destructive: 'bg-destructive',
    info: 'bg-info',
    secondary: 'bg-subtle',
  };
  return <span aria-hidden className={cn('inline-block size-1.5 shrink-0 rounded-full', bg[tone], pulse && 'hn-live-dot', className)} />;
}

export function SeverityBadge({ severity }: { severity: string }) {
  const tone = severityTone(severity) as BadgeProps['variant'];
  return <Badge variant={tone}>{severity}</Badge>;
}

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const tone = statusTone(status) as BadgeProps['variant'];
  return <Badge variant={tone}>{label ?? humanize(status)}</Badge>;
}

export function SourceBadge({ source }: { source: string }) {
  const s = source.toLowerCase();
  const variant: BadgeProps['variant'] =
    s === 'demo' ? 'warning' : s === 'measured' || s === 'local_host' || s === 'router' || s === 'scan' || s === 'os' ? 'success' : s === 'inferred' || s === 'estimated' ? 'info' : s === 'unavailable' || s === 'unavailable' ? 'secondary' : 'secondary';
  const text = s === 'local_host' ? 'measured · this computer' : s === 'router' ? 'measured · router' : s === 'demo' ? 'synthetic · demo' : humanize(s);
  return <Badge variant={variant}>{text}</Badge>;
}

export function ErrorState({ message, onRetry, className }: { message: string; onRetry?: () => void; className?: string }) {
  return (
    <div className={cn('flex h-full flex-col items-center justify-center gap-2 rounded-[var(--radius)] border border-destructive/30 bg-destructive/5 p-4 text-center', className)}>
      <AlertTriangle className="size-5 text-destructive" />
      <div className="text-xs font-medium text-foreground">Could not load this data</div>
      <p className="max-w-md text-[11px] text-muted-foreground">{message}</p>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw /> Retry
        </Button>
      ) : null}
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, detail, action, className }: { icon?: LucideIcon; title: string; detail?: string; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex h-full flex-col items-center justify-center gap-1.5 p-4 text-center', className)}>
      <Icon className="size-5 text-subtle" />
      <div className="text-xs font-medium text-foreground">{title}</div>
      {detail ? <p className="max-w-md text-[11px] text-subtle">{detail}</p> : null}
      {action}
    </div>
  );
}

export function LoadingBlock({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-2 p-1', className)} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-5" style={{ width: `${70 + ((i * 13) % 28)}%` }} />
      ))}
    </div>
  );
}

/** Shows a capability's honest status, explanation, and next step. */
export function CapabilityNotice({ capability, className }: { capability: Capability | undefined; className?: string }) {
  if (!capability) return null;
  const tone = statusTone(capability.status);
  const Icon = tone === 'destructive' || tone === 'info' ? CircleSlash : Info;
  return (
    <div className={cn('flex flex-col gap-1 rounded-[var(--radius)] border border-border bg-surface px-3 py-2 text-[11px]', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <Icon className={cn('size-3.5 shrink-0', tone === 'destructive' ? 'text-warning' : 'text-info')} />
        <span className="font-medium text-foreground">{capability.name}</span>
        <Badge variant={tone === 'success' ? 'success' : tone === 'destructive' ? 'warning' : (tone as BadgeProps['variant'])}>{capabilityLabel(capability.status)}</Badge>
      </div>
      {capability.detail ? <p className="text-muted-foreground">{capability.detail}</p> : null}
      {capability.setup ? <p className="text-subtle">Next step: {capability.setup}</p> : null}
    </div>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <button
      type="button"
      aria-label={`${label}: ${text}`}
      className="inline-flex size-4 items-center justify-center rounded-[2px] text-subtle transition-colors hover:text-foreground focus-visible:outline-1.5 focus-visible:outline-ring"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          toast.success('Copied to clipboard');
          setTimeout(() => setCopied(false), 1200);
        } catch {
          toast.error('Clipboard is not available');
        }
      }}
    >
      {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
    </button>
  );
}

export function InfoRow({ label, value, mono, copy, className }: { label: string; value: React.ReactNode; mono?: boolean; copy?: string; className?: string }) {
  return (
    <div className={cn('flex items-center justify-between gap-2 border-b border-border/40 py-1 text-[11px] last:border-0', className)}>
      <span className="shrink-0 text-subtle">{label}</span>
      <span className={cn('flex min-w-0 items-center gap-1 text-right text-foreground', mono && 'font-technical')}>
        <span className="truncate">{value === '' || value === null || value === undefined ? '—' : value}</span>
        {copy ? <CopyButton text={copy} label={label} /> : null}
      </span>
    </div>
  );
}

/** Small inline notice used for stale data or degraded states. */
export function InlineNote({ tone = 'info', children, className }: { tone?: 'info' | 'warning' | 'destructive'; children: React.ReactNode; className?: string }) {
  const styles = {
    info: 'border-info/30 bg-info/5 text-info',
    warning: 'border-warning/35 bg-warning/5 text-warning',
    destructive: 'border-destructive/35 bg-destructive/5 text-destructive',
  };
  return <div className={cn('flex items-start gap-1.5 rounded-[var(--radius)] border px-2.5 py-1.5 text-[11px]', styles[tone], className)}><Info className="mt-0.5 size-3.5 shrink-0" /><div className="min-w-0 text-muted-foreground">{children}</div></div>;
}

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return <kbd className={cn('rounded-[2px] border border-border bg-elevated px-1 font-technical text-[10px] text-muted-foreground', className)}>{children}</kbd>;
}

/** Compact check row used in capability lists. */
export function CapabilityRow({ capability }: { capability: Capability }) {
  const tone = statusTone(capability.status);
  const variant: BadgeProps['variant'] = tone === 'success' ? 'success' : tone === 'warning' ? 'warning' : tone === 'destructive' ? 'destructive' : 'info';
  return (
    <div className="flex flex-col gap-1 border-b border-border/40 py-2 last:border-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">{capability.name}</span>
        <Badge variant={variant}>{capabilityLabel(capability.status)}</Badge>
      </div>
      <p className="text-[11px] leading-relaxed text-muted-foreground">{capability.detail}</p>
      {capability.setup ? <p className="text-[11px] text-subtle">Next step: {capability.setup}</p> : null}
    </div>
  );
}
