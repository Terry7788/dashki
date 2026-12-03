'use client';

// Small shared pieces of the AI Smart Coach screens. Styles: the `.co-*` block in globals.css.

import { ReactNode, useEffect, useLayoutEffect } from 'react';
import { Check, Flame, HelpCircle, Minus, X } from 'lucide-react';
import { useBackClose } from '@/lib/backClose';
import { shortKcal, weekdayLong, weekdayShort, type DayStatus } from '@/lib/coach';

// ─── Sheet ───────────────────────────────────────────────────────────────────
// A bottom sheet on phones and a centred panel from 700 px, as tall as its
// content. `side` sits under the main part on phones and beside it when wide.

// The page behind stays put while a sheet is open. Counted, because the
// question sheet can open on top of a check-in: the page unlocks with the last one.
let openSheets = 0;
let lockedAt = 0;
function useSheetLock() {
  useLayoutEffect(() => {
    const b = document.body.style;
    if (openSheets === 0) {
      lockedAt = window.scrollY;
      Object.assign(b, { position: 'fixed', top: `-${lockedAt}px`, left: '0', right: '0', overflow: 'hidden', width: '100%' });
    }
    openSheets++;
    return () => {
      openSheets--;
      if (openSheets > 0) return;
      Object.assign(b, { position: '', top: '', left: '', right: '', overflow: '', width: '' });
      window.scrollTo({ top: lockedAt, left: 0, behavior: 'instant' as ScrollBehavior });
    };
  }, []);
}

export function CoachSheet({
  eyebrow,
  title,
  onClose,
  children,
  side,
  foot,
  width = 440,
  sideWidth = 320,
}: {
  eyebrow?: ReactNode;
  title: string;
  onClose: () => void;
  children: ReactNode;
  side?: ReactNode;
  foot?: ReactNode;
  width?: number;
  sideWidth?: number;
}) {
  useSheetLock();
  useBackClose(true, onClose);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [onClose]);

  return (
    <div className="fs-wrap" role="dialog" aria-modal="true" aria-label={title}>
      <div className="fs-back" onClick={onClose} aria-hidden="true" />
      <div
        className="fs-panel compact co-sheet"
        style={{ ['--co-w' as string]: `${width}px`, ['--co-side' as string]: `${sideWidth}px` }}
      >
        <div className="fs-grab" />
        <div className="fs-head">
          <div style={{ minWidth: 0, flex: 1 }}>
            {eyebrow && <div className="co-lbl">{eyebrow}</div>}
            <h2 className="fs-title">{title}</h2>
          </div>
          <button type="button" className="fs-x" onClick={onClose} aria-label="Close">
            <X style={{ width: 18, height: 18 }} />
          </button>
        </div>
        <div className={`co-sheet-body${side ? ' has-side' : ''}`}>
          <div className="co-sheet-main">{children}</div>
          {side && <div className="co-sheet-side">{side}</div>}
        </div>
        {foot && <div className="fs-foot">{foot}</div>}
      </div>
    </div>
  );
}

// ─── Streak ──────────────────────────────────────────────────────────────────

export function StreakPill({ streak }: { streak: { days: number; today: boolean } }) {
  const lit = streak.days > 0;
  const text =
    streak.days === 0 ? 'No complete days yet' : `${streak.days} complete ${streak.days === 1 ? 'day' : 'days'}`;
  return (
    <span className={`co-pill${lit ? '' : ' dim'}`} title="Fully logged days in a row">
      <Flame className="co-ico" style={{ color: lit ? '#F97316' : undefined }} />
      {text}
    </span>
  );
}

// ─── Week strip ──────────────────────────────────────────────────────────────

export interface StripDay {
  date: string;
  status: DayStatus;
  kcal: number;
}

function describe(d: StripDay): string {
  const day = weekdayLong(d.date);
  switch (d.status) {
    case 'complete':
      return `${day}: fully logged, ${d.kcal} kcal`;
    case 'short':
      return `${day}: looks short at ${d.kcal} kcal. Answer the coach's question`;
    case 'empty':
      return `${day}: nothing logged. Answer the coach's question`;
    case 'skipped':
      return `${day}: left out`;
    case 'today':
      return `${day}: today, ${d.kcal} kcal so far`;
    default:
      return `${day}: not counted`;
  }
}

/** Seven (or fewer) days. Days the coach has a question about, and days that
 *  were left out, open the question when `onDay` is given. */
export function WeekStrip({ days, onDay, long }: { days: StripDay[]; onDay?: (date: string) => void; long?: boolean }) {
  return (
    <div className="co-week" style={days.length < 7 ? { gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` } : undefined}>
      {days.map((d) => {
        const ask = d.status === 'short' || d.status === 'empty';
        const cls = d.status === 'complete' ? 'complete' : ask ? 'ask' : d.status === 'skipped' ? 'out' : d.status;
        const label = long ? weekdayShort(d.date) : weekdayShort(d.date).slice(0, 1);
        const value =
          d.status === 'complete' || d.status === 'today'
            ? shortKcal(d.kcal)
            : d.status === 'short'
            ? shortKcal(d.kcal)
            : d.status === 'empty'
            ? 'none'
            : d.status === 'skipped'
            ? 'out'
            : '·';
        const inner = (
          <>
            {label}
            <span className="dot" aria-hidden="true">
              {d.status === 'complete' ? <Check /> : ask ? <HelpCircle /> : d.status === 'skipped' ? <Minus /> : null}
            </span>
            <b>{value}</b>
          </>
        );
        const canOpen = onDay && (ask || d.status === 'skipped');
        return canOpen ? (
          <button key={d.date} type="button" className={`co-day ${cls}`} onClick={() => onDay(d.date)} aria-label={describe(d)}>
            {inner}
          </button>
        ) : (
          <div key={d.date} className={`co-day ${cls}`} role="img" aria-label={describe(d)}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}

// ─── Trend chart ─────────────────────────────────────────────────────────────

export interface TrendPoint {
  date: string;
  weight_kg: number;
  trend_kg: number;
}

function dayNumber(iso: string): number {
  return Math.round(new Date(iso + 'T12:00:00').getTime() / 86400000);
}

/** Scale readings as dots, the smoothed trend as a line, and the goal as a
 *  dashed line when it is close enough to fit. */
export function TrendChart({ series, goalKg, height = 160 }: { series: TrendPoint[]; goalKg?: number | null; height?: number }) {
  if (series.length < 2) {
    return (
      <div className="co-card flat" style={{ minHeight: 72, justifyContent: 'center', alignItems: 'center', textAlign: 'center' }}>
        <p className="co-sm">Weigh in on two different days to see your trend.</p>
      </div>
    );
  }
  const W = 600;
  const H = 200;
  const x0 = dayNumber(series[0].date);
  const span = Math.max(13, dayNumber(series[series.length - 1].date) - x0);
  let lo = Math.min(...series.map((p) => Math.min(p.weight_kg, p.trend_kg)));
  let hi = Math.max(...series.map((p) => Math.max(p.weight_kg, p.trend_kg)));
  const showGoal = goalKg != null && goalKg > lo - 3 && goalKg < hi + 3;
  if (showGoal) {
    lo = Math.min(lo, goalKg as number);
    hi = Math.max(hi, goalKg as number);
  }
  const pad = Math.max(0.3, (hi - lo) * 0.15);
  lo -= pad;
  hi += pad;
  const x = (iso: string) => 8 + ((dayNumber(iso) - x0) / span) * (W - 16);
  const y = (kg: number) => 8 + ((hi - kg) / (hi - lo)) * (H - 16);
  const trend = series.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)} ${y(p.trend_kg).toFixed(1)}`).join(' ');
  // Zero-length round-capped strokes stay round however the chart is stretched.
  const dots = series.map((p) => `M${x(p.date).toFixed(1)} ${y(p.weight_kg).toFixed(1)}h0`).join(' ');
  const last = series[series.length - 1];

  return (
    <div>
      <div
        className="co-chart"
        style={{ height }}
        role="img"
        aria-label={`Weight from ${series[0].weight_kg} kg to ${last.weight_kg} kg over ${series.length} weigh-ins. Trend now ${last.trend_kg.toFixed(1)} kg.`}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {[0.25, 0.5, 0.75].map((f) => (
            <path key={f} d={`M0 ${H * f}H${W}`} stroke="var(--color-border)" strokeWidth="1" vectorEffect="non-scaling-stroke" fill="none" />
          ))}
          {showGoal && (
            <path d={`M0 ${y(goalKg as number).toFixed(1)}H${W}`} stroke="var(--color-success)" strokeWidth="1.5" strokeDasharray="4 5" vectorEffect="non-scaling-stroke" fill="none" />
          )}
          <path d={dots} stroke="var(--color-warm-gray-300)" strokeWidth="7" strokeLinecap="round" vectorEffect="non-scaling-stroke" fill="none" />
          <path d={trend} stroke="var(--color-primary)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" fill="none" />
        </svg>
        <span className="ax" style={{ top: 0 }}>{hi.toFixed(1)}</span>
        <span className="ax" style={{ bottom: 0 }}>{lo.toFixed(1)}</span>
      </div>
      <div className="co-legend" style={{ marginTop: 8 }}>
        <span><i style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--color-warm-gray-300)' }} />Scale</span>
        <span><i style={{ width: 14, height: 3, borderRadius: 2, background: 'var(--color-primary)' }} />Trend</span>
        {showGoal && <span><i style={{ width: 14, height: 0, borderTop: '2px dashed var(--color-success)' }} />Goal {goalKg} kg</span>}
      </div>
    </div>
  );
}
