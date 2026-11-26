'use client';

// On the Weight page, coach users see the coach's numbers (trend weight,
// calculated burn, goal date) where the fixed-TDEE journey card used to be.

import Link from 'next/link';
import { dayMonth, fmtKcal, type CoachState } from '@/lib/coach';
import { TrendChart } from './parts';

export default function CoachWeightCard({ state }: { state: CoachState }) {
  if (!state.tdee || !state.goal) return null;
  const { goal, tdee } = state;
  const trend = state.trend?.kg ?? null;
  return (
    <section className="co-card accent" style={{ marginTop: 16 }} aria-label="From your coach">
      <div className="co-row sp wrap">
        <span className="co-lbl">From your coach</span>
        <Link href="/coach" className="co-link">Open coach</Link>
      </div>
      <div className="co-stats">
        <div className="co-card flat">
          <span className="co-lbl">Trend</span>
          <span className="co-mid">{trend !== null ? trend.toFixed(1) : '–'}</span>
          <span className="co-unit">kg</span>
        </div>
        <div className="co-card flat">
          <span className="co-lbl">Burn</span>
          <span className="co-mid">{fmtKcal(tdee.value)}</span>
          <span className="co-unit">{tdee.source === 'estimate' ? 'kcal, estimate' : 'kcal a day'}</span>
        </div>
        <div className="co-card flat">
          <span className="co-lbl">{goal.type === 'maintain' ? 'Goal' : 'Goal date'}</span>
          <span className="co-mid">{goal.type === 'maintain' ? 'Hold' : goal.date ? dayMonth(goal.date) : goal.remaining_kg === null && trend !== null ? 'Done' : '–'}</span>
          <span className="co-unit">{goal.type === 'maintain' ? 'your weight' : `${goal.weight_kg} kg`}</span>
        </div>
      </div>
      <p className="co-sm">
        The trend smooths out day-to-day jumps on the scale. The burn uses fully logged days only, so a missed dinner
        does not drag it down.
      </p>
      <TrendChart series={state.trend?.series ?? []} goalKg={goal.weight_kg} height={150} />
    </section>
  );
}
