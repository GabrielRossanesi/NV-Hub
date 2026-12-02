import React from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';

type MetricTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

interface MetricCardProps {
  title: string;
  value: string | number;
  icon?: React.ReactNode;
  description?: string;
  trend?: {
    value: string;
    type: 'positive' | 'negative' | 'neutral';
  };
  tone?: MetricTone;
  href?: string;
  variant?: 'card' | 'strip';
}

const toneClasses: Record<MetricTone, string> = {
  neutral: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
};

const valueToneClasses: Record<MetricTone, string> = {
  neutral: 'text-foreground',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  info: 'text-info',
};

export function MetricCard({
  title,
  value,
  icon,
  description,
  trend,
  tone = 'neutral',
  href,
  variant = 'card',
}: MetricCardProps) {
  const inStrip = variant === 'strip';
  const content = (
    <>
      {!inStrip && <span className={`absolute inset-x-0 top-0 h-0.5 ${toneClasses[tone]}`} aria-hidden="true" />}
      <div className="flex items-start justify-between gap-3">
        <span className={`font-medium ${inStrip ? 'text-body-small text-foreground-secondary' : 'text-label text-foreground-muted'}`}>{title}</span>
        {icon && <span className="text-foreground-muted" aria-hidden="true">{icon}</span>}
      </div>
      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <span className={`block font-semibold tracking-tight tabular-nums ${inStrip ? `text-metric ${valueToneClasses[tone]}` : 'font-mono text-metric text-foreground'}`}>
            {value}
          </span>
          {(description || trend) && (
            <p className={`mt-1 text-caption text-foreground-muted ${inStrip ? '' : 'truncate'}`}>
              {trend?.value || description}
            </p>
          )}
        </div>
        {href && <ArrowUpRight className="h-4 w-4 shrink-0 text-foreground-muted transition-colors group-hover:text-primary" aria-hidden="true" />}
      </div>
    </>
  );

  const classes = inStrip
    ? 'group relative min-w-0 bg-surface p-card transition-colors hover:bg-surface-subtle'
    : 'nv-metric group relative min-h-28 overflow-hidden rounded-lg border border-border bg-surface p-card shadow-subtle transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-none';

  return href ? (
    <Link href={href} className={`${classes} block focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary`}>
      {content}
    </Link>
  ) : (
    <div className={classes}>{content}</div>
  );
}

export default MetricCard;
