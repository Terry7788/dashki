'use client';

// The Coach page: this week's targets, the calculated burn, trend weight, the
// goal, the week so far and every weekly check-in. Home's coach card links here.

import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useCoach, refreshCoach, dayMonth, fmtKcal, weekRange, weekdayLong, type CheckinSummary, type CoachState } from '@/lib/coach';
import { StreakPill, TrendChart, WeekStrip } from '@/components/coach/parts';
import CheckinSheet from '@/components/coach/CheckinSheet';
import CoachSetup from '@/components/coach/CoachSetup';
import DayQuestionSheet from '@/components/coach/DayQuestionSheet';
import { OfferPoints } from '@/components/coach/CoachOffer';

const PAGE: React.CSSProperties = { maxWidth: 1120, margin: '0 auto', padding: '24px 16px 80px' };
const H1: React.CSSProperties = { fontSize: 22, fontWeight: 700, letterSpacing: '-0.4px', margin: 0, color: 'var(--color-foreground)' };

function outcome(c: CheckinSummary): string {
  const moved = c.proposed.calories !== c.target_prev.calories;
  if (c.decision === null) return 'Waiting for your answer';
  if (c.decision === 'expired') return 'Not answered, nothing changed';
  if (c.decision === 'accepted') {
    return moved
      ? `${fmtKcal(c.target_prev.calories)} to ${fmtKcal(c.proposed.calories)} kcal · accepted`
      : `Protein ${c.target_prev.protein} to ${c.proposed.protein} g · accepted`;
  }
  if (!c.changed) return c.confidence === 'none' ? 'Too little data to change anything' : `Stayed at ${fmtKcal(c.target_prev.calories)} kcal`;
  return `Kept ${fmtKcal(c.target_prev.calories)} kcal`;
}

function Intro({ state }: { state: CoachState }) {
  const [setup, setSetup] = useState(false);
  return (
    <main className="page-mount" style={{ ...PAGE, maxWidth: 640 }}>
      <h1 style={H1}>Coach</h1>
      <p className="co-sub" style={{ marginTop: 6 }}>An optional coach that sets your calories from what your body is really doing.</p>
      <div className="co-card" style={{ marginTop: 16, gap: 16 }}>
        <OfferPoints />
        <button type="button" className="co-btn pri tall block" onClick={() => setSetup(true)}>
          Set up coaching
        </button>
        <p className="co-sm">It takes about a minute. You can turn it off again in Settings, and your old goals come back.</p>
      </div>
      {setup && <CoachSetup mode="setup" state={state} onClose={() => setSetup(false)} />}
    </main>
  );
}

export default function CoachPage() {
  const state = useCoach();
  const [checkinId, setCheckinId] = useState<number | null>(null);
  const [dayOpen, setDayOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);

  // If the coach cannot be reached, say so instead of loading for ever.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (state) return;
    const t = setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(t);
  }, [state]);

  if (!state) {
    return (
      <main className="page-mount" style={PAGE}>
        <h1 style={H1}>Coach</h1>
        {slow ? (
          <div className="co-card" style={{ marginTop: 16, maxWidth: 480 }}>
            <p className="co-sub">The coach could not be reached. The rest of the app still works.</p>
            <button type="button" className="co-btn" style={{ alignSelf: 'flex-start' }} onClick={() => { setSlow(false); refreshCoach(); }}>
              Try again
            </button>
          </div>
        ) : (
          <div className="skeleton" style={{ height: 320, borderRadius: 12, marginTop: 16 }} />
        )}
      </main>
    );
  }
  if (!state.enabled || !state.tdee || !state.goal || !state.streak) return <Intro state={state} />;

  const { goal, tdee } = state;
  const trend = state.trend?.kg ?? null;
  const last = state.last_weight;
  const goalLine =
    goal.type === 'maintain'
      ? 'holding your weight'
      : `${goal.type === 'lose' ? 'losing' : 'gaining'} ${goal.pace_kg_week} kg a week`;
  const next = state.next_checkin ? `${weekdayLong(state.next_checkin)} ${dayMonth(state.next_checkin)}` : 'Monday';
  const done = goal.start_weight_kg !== null && goal.current_kg !== null ? Math.abs(goal.start_weight_kg - goal.current_kg) : null;
  const week = state.week ?? [];
  const counted = week.filter((d) => d.status !== 'off' && d.status !== 'today');
  const pending = state.checkin ?? null;
  const checkins = state.checkins ?? [];

  return (
    <main className="page-mount" style={PAGE}>
      <div className="co-row sp wrap" style={{ gap: 12 }}>
        <div className="co-col">
          <h1 style={H1}>Coach</h1>
          <p className="co-sub">
            Day {state.day_number} · {goalLine} · next check-in {next}
          </p>
        </div>
        <div className="co-row wrap">
          <StreakPill streak={state.streak} />
          <button type="button" className="co-btn" onClick={() => setEdit(true)}>Goal and pace</button>
        </div>
      </div>

      <div className="co-page">
        {pending && (
          <section className="co-card accent wide" aria-label="Check-in ready">
            <div className="co-row sp wrap" style={{ gap: 12 }}>
              <div className="co-col">
                <span className="co-pill blue" style={{ alignSelf: 'flex-start' }}>Check-in ready</span>
                <h2 className="co-title">Your week of {weekRange(pending.week_start, pending.week_end)} is reviewed</h2>
                <p className="co-sub">{pending.complete_days} of {pending.total_days} days fully logged.</p>
              </div>
              <button type="button" className="co-btn pri" onClick={() => setCheckinId(pending.id)}>Open check-in</button>
            </div>
          </section>
        )}

        <section className="co-card accent" aria-label="This week's targets">
          <span className="co-lbl">Your targets</span>
          <div className="co-stats two">
            <div className="co-col">
              <span className="co-big" style={{ fontSize: 30 }}>{fmtKcal(state.targets.calories)}</span>
              <span className="co-unit">kcal a day</span>
            </div>
            <div className="co-col">
              <span className="co-big" style={{ fontSize: 30 }}>{state.targets.protein}</span>
              <span className="co-unit">g protein a day</span>
            </div>
          </div>
        </section>

        <div className="co-stats two" style={{ gap: 12 }}>
          <section className="co-card" style={{ gap: 4 }} aria-label="Your burn">
            <span className="co-lbl">Your burn</span>
            <span className="co-big">{fmtKcal(tdee.value)}</span>
            <span className="co-unit">
              {tdee.source === 'estimate' ? 'kcal a day · starting estimate' : 'kcal a day · calculated'}
            </span>
          </section>
          <section className="co-card" style={{ gap: 4 }} aria-label="Trend weight">
            <span className="co-lbl">Trend weight</span>
            <span className="co-big">{trend !== null ? trend.toFixed(1) : '–'}</span>
            <span className="co-unit">
              {last ? `kg · scale said ${last.weight_kg} ${last.date === state.today ? 'today' : `on ${dayMonth(last.date)}`}` : 'no weigh-ins yet'}
            </span>
          </section>
        </div>

        <section className="co-card" aria-label="Goal and trend">
          <div className="co-row sp wrap">
            <span className="co-lbl">{goal.type === 'maintain' ? 'Weight trend' : `Goal ${goal.weight_kg} kg`}</span>
            {goal.date && <span className="co-sm">around {dayMonth(goal.date)}</span>}
          </div>
          {goal.type !== 'maintain' && goal.progress !== null && (
            <>
              <div className="co-bar" role="img" aria-label={`${Math.round(goal.progress * 100)}% of the way to the goal`}>
                <i style={{ width: `${Math.round(goal.progress * 100)}%` }} />
              </div>
              <div className="co-row sp wrap">
                <span className="co-sm">Start <span className="co-num">{goal.start_weight_kg}</span></span>
                <span className="co-sm">
                  {goal.remaining_kg === null ? (
                    'Goal reached'
                  ) : (
                    <>
                      <span className="co-num">{(done ?? 0).toFixed(1)}</span> kg {goal.type === 'lose' ? 'down' : 'up'} · <span className="co-num">{goal.remaining_kg}</span> to go
                    </>
                  )}
                </span>
              </div>
            </>
          )}
          <TrendChart series={state.trend?.series ?? []} goalKg={goal.weight_kg} />
        </section>

        <div className="co-col" style={{ gap: 12 }}>
          <section className="co-card" aria-label="This week">
            <div className="co-row sp wrap">
              <span className="co-lbl">This week</span>
              <span className="co-sm">
                {counted.length === 0
                  ? 'Starts today'
                  : `${counted.filter((d) => d.status === 'complete').length} of ${counted.length} days complete`}
              </span>
            </div>
            <WeekStrip days={week} onDay={setDayOpen} />
            {week.some((d) => d.status === 'short' || d.status === 'empty') && (
              <p className="co-sm">Tap a day with a question mark to say what happened. It is left out until you do.</p>
            )}
          </section>

          <section className="co-card" style={{ padding: '6px 16px' }} aria-label="Check-ins">
            {checkins.length === 0 ? (
              <p className="co-sub" style={{ padding: '10px 0' }}>
                No check-ins yet. The first one is ready on {next}.
              </p>
            ) : (
              <div className="co-list">
                {checkins.map((c) => (
                  <button key={c.id} type="button" onClick={() => setCheckinId(c.id)}>
                    <span>
                      <strong>Week of {weekRange(c.week_start, c.week_end)}</strong>
                      <small>{outcome(c)}</small>
                    </span>
                    <ChevronRight className="co-ico" style={{ color: 'var(--color-muted-foreground)' }} />
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {checkinId !== null && <CheckinSheet id={checkinId} onClose={() => setCheckinId(null)} onDay={setDayOpen} />}
      {dayOpen && <DayQuestionSheet date={dayOpen} onClose={() => setDayOpen(null)} />}
      {edit && <CoachSetup mode="edit" state={state} onClose={() => setEdit(false)} />}
    </main>
  );
}
