import React from 'react';
import type { Provenance, ProvenanceKind } from '../../core/types';

export function Panel({
  title, right, children, className = '', bodyClass = '',
}: {
  title?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode;
  className?: string; bodyClass?: string;
}) {
  return (
    <div className={`panel flex flex-col min-h-0 ${className}`}>
      {title !== undefined && (
        <div className="panel-head">
          <span className="truncate">{title}</span>
          {right && <span className="flex items-center gap-1.5 shrink-0">{right}</span>}
        </div>
      )}
      <div className={`min-h-0 flex-1 ${bodyClass}`}>{children}</div>
    </div>
  );
}

export function Stat({
  label, value, unit, hint, tone = 'default',
}: {
  label: string; value: React.ReactNode; unit?: string; hint?: string;
  tone?: 'default' | 'good' | 'warn' | 'bad' | 'accent';
}) {
  const tones: Record<string, string> = {
    default: 'text-ink',
    good: 'text-accent-good',
    warn: 'text-accent-warm',
    bad: 'text-accent-bad',
    accent: 'text-accent',
  };
  return (
    <div className="px-2.5 py-1.5 min-w-0" title={hint}>
      <div className="label truncate">{label}</div>
      <div className={`metric text-[13px] leading-tight truncate ${tones[tone]}`}>
        {value}
        {unit && <span className="text-ink-faint text-2xs ml-0.5">{unit}</span>}
      </div>
    </div>
  );
}

export function Field({
  label, hint, children, inline = false,
}: { label: string; hint?: string; children: React.ReactNode; inline?: boolean }) {
  return (
    <label className={inline ? 'flex items-center justify-between gap-3 py-1' : 'block py-1'} title={hint}>
      <span className="label block mb-1 leading-none">{label}</span>
      {children}
    </label>
  );
}

export function Slider({
  label, value, min, max, step, onChange, format, hint, disabled,
}: {
  label: string; value: number; min: number; max: number; step: number;
  onChange: (v: number) => void; format?: (v: number) => string; hint?: string; disabled?: boolean;
}) {
  return (
    <div className="py-1" title={hint}>
      <div className="flex items-baseline justify-between gap-2 mb-1">
        <span className="label truncate">{label}</span>
        <span className="metric text-2xs text-ink-dim shrink-0">{format ? format(value) : value}</span>
      </div>
      <input
        type="range" min={min} max={max} step={step} value={value} disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full disabled:opacity-40"
      />
    </div>
  );
}

export function Toggle({
  label, checked, onChange, hint,
}: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex items-center gap-2 py-1 cursor-pointer" title={hint}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="text-xs text-ink-dim">{label}</span>
    </label>
  );
}

const KIND_STYLE: Record<ProvenanceKind, string> = {
  MEASURED: 'border-accent-good/50 text-accent-good bg-accent-good/10',
  DERIVED: 'border-accent/50 text-accent bg-accent/10',
  SYNTHETIC: 'border-accent-warm/50 text-accent-warm bg-accent-warm/10',
  MODEL: 'border-accent-vio/50 text-accent-vio bg-accent-vio/10',
  SIMULATED: 'border-ink-faint/50 text-ink-dim bg-ink-faint/10',
};

export function KindTag({ kind, children }: { kind: ProvenanceKind; children?: React.ReactNode }) {
  return <span className={`tag ${KIND_STYLE[kind]}`}>{children ?? kind}</span>;
}

export function ProvenanceBadge({ p, compact }: { p: Provenance; compact?: boolean }) {
  if (compact) {
    return (
      <span className="flex items-center gap-1.5 min-w-0">
        <KindTag kind={p.kind} />
        <span className="text-2xs text-ink-dim truncate">{p.label}</span>
      </span>
    );
  }
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <KindTag kind={p.kind} />
        <span className="text-xs text-ink">{p.label}</span>
      </div>
      <dl className="grid grid-cols-[104px_1fr] gap-x-3 gap-y-1 text-2xs">
        {([
          ['Species', p.species], ['Sex', p.sex], ['Coverage', p.coverage], ['Version', p.version],
          ['Source', p.sourceName], ['Licence', p.license],
        ] as [string, string | undefined][])
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <React.Fragment key={k}>
              <dt className="label pt-px">{k}</dt>
              <dd className="text-ink-dim break-words">{v}</dd>
            </React.Fragment>
          ))}
        {p.sourceUrl && (
          <>
            <dt className="label pt-px">Source URL</dt>
            <dd>
              <a href={p.sourceUrl} target="_blank" rel="noreferrer noopener" className="text-accent hover:underline break-all">
                {p.sourceUrl}
              </a>
            </dd>
          </>
        )}
        {p.citation && (
          <>
            <dt className="label pt-px">Citation</dt>
            <dd className="text-ink-dim break-words">{p.citation}</dd>
          </>
        )}
        {p.notes && (
          <>
            <dt className="label pt-px">Notes</dt>
            <dd className="text-ink-faint break-words">{p.notes}</dd>
          </>
        )}
      </dl>
    </div>
  );
}

export function Callout({
  tone = 'info', title, children,
}: { tone?: 'info' | 'warn' | 'model'; title?: string; children: React.ReactNode }) {
  const styles = {
    info: 'border-accent/30 bg-accent/5',
    warn: 'border-accent-warm/40 bg-accent-warm/5',
    model: 'border-accent-vio/30 bg-accent-vio/5',
  }[tone];
  return (
    <div className={`border rounded-sm px-2.5 py-2 text-2xs leading-relaxed text-ink-dim ${styles}`}>
      {title && <div className="label mb-1 text-ink">{title}</div>}
      {children}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="h-full grid place-items-center text-2xs text-ink-faint p-6 text-center">{children}</div>;
}

export const fmt = {
  n: (v: number, d = 0) => (Number.isFinite(v) ? v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }) : '—'),
  pct: (v: number, d = 1) => (Number.isFinite(v) ? (v * 100).toFixed(d) + '%' : '—'),
  bytes: (b: number) => {
    if (!Number.isFinite(b)) return '—';
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    let v = b;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return v.toFixed(v < 10 && i > 0 ? 1 : 0) + ' ' + u[i];
  },
  time: (s: number) => {
    const m = Math.floor(s / 60);
    const r = s - m * 60;
    return m > 0 ? `${m}m ${r.toFixed(1)}s` : `${r.toFixed(2)}s`;
  },
  date: (t: number) => new Date(t).toLocaleString(),
};
