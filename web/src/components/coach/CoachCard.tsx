'use client';

// The coach on Home. One of: a question about yesterday, "check-in ready", or
// a calm summary; plus a one-tap weigh-in when there is none today.

import Link from 'next/link';
import { useState } from 'react';
import { Target } from 'lucide-react';
import { MEAL_LABELS } from '@/components/food/FoodSheet';
import { answerCoachDay, dayMonth, fmtKcal, publishCoach, weekdayLong, type CoachState, type DayQuestion } from '@/lib/coach';
import { StreakPill } from './parts';
import CheckinSheet from './CheckinSheet';
import DayQuestionSheet from './DayQuestionSheet';

function listMeals(q: DayQuestion): string {
  const logged = q.meals.filter((m) => m.count > 0).map((m) => MEAL_LABELS[m.type].toLowerCase());
  const main = q.missing.map((m) => MEAL_LABELS[m].toLowerCase());
  const words = (w: string[], last: string) => (w.length <= 1 ? w.join('') : `${w.slice(0, -1).join(', ')} ${last} ${w[w.length - 1]}`);
  const had = words(logged, 'and');
  const not = main.length ? `no ${words(main, 'or')}` : '';
  return [had, not].filter(Boolean).join(', ');
}

export default function CoachCard({ state, onWeighIn }: { state: CoachState; onWeighIn: () => void }) {
  const [checkinId, setCheckinId] = useState<number | null>(null);
  const [dayOpen, setDayOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!state.enabled || !state.tdee || !state.streak) return null;

  const q = state.question ?? null;
  const c = state.checkin ?? null;
  const calm = !q && !c;

  async function answer(a: 'complete' | 'skip') {
    if (!q) return;
    setBusy(true);
    setError('');
    try {
      publishCoach(await answerCoachDay(q.date, a));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const trend = state.trend?.kg ?? null;
  const change = state.trend?.change_week ?? null;
  const stats = (
    <div className="co-stats co-home-stats">
      <div className="co-col">
        <span className="co-lbl">Target</span>
        <span className="co-mid">{fmtKcal(state.targets.calories)}</span>
        <span className="co-unit">kcal a day</span>
      </div>
      <div className="co-col">
        <span className="co-lbl">Your burn</span>
        <span className="co-mid">{fmtKcal(state.tdee.value)}</span>
        <span className="co-unit">{state.tdee.source === 'estimate' ? 'estimate' : 'kcal a day'}</span>
      </div>
      <div className="co-col">
        <span className="co-lbl">Trend</span>
        <span className="co-mid">{trend !== null ? trend.toFixed(1) : '–'}</span>
        <span className="co-unit">
          {trend === null ? 'no weigh-ins' : change === null || change === 0 ? 'kg' : `kg, ${change < 0 ? 'down' : 'up'} ${Math.abs(change).toFixed(1)}`}
        </span>
      </div>
    </div>
  );

  let text;
  let buttons;
  if (q) {
    const day = weekdayLong(q.date);
    text = (
      <div className="co-col">
        <h2 className="co-title">{q.status === 'empty' ? 'Nothing logged yesterday' : 'Yesterday looks short'}</h2>
        <p className="co-sub">
          {q.status === 'empty' ? (
            <>You logged no food on {day}. What happened?</>
          ) : (
            <>
              You logged <span className="co-num">{fmtKcal(q.kcal)}</span> kcal on {day}: {listMeals(q)}. Did you eat anything else?
            </>
          )}
        </p>
        {q.status !== 'empty' && (
          <button type="button" className="co-link" style={{ alignSelf: 'flex-start' }} onClick={() => setDayOpen(q.date)}>
            See what you logged
          </button>
        )}
      </div>
    );
    buttons = (
      <div className="co-btns">
        <a className="co-btn pri block" href={`/journal?date=${q.date}&addFood=${q.suggest_meal}`}>
          Log what I ate
        </a>
        <div className={q.can_complete ? 'co-btns2' : 'co-btns'}>
          {q.can_complete && (
            <button type="button" className="co-btn" disabled={busy} onClick={() => answer('complete')}>
              That was everything
            </button>
          )}
          <button type="button" className="co-btn" disabled={busy} onClick={() => answer('skip')}>
            Don&rsquo;t remember
          </button>
        </div>
      </div>
    );
  } else if (c) {
    const up = c.proposed.calories > c.target_prev.calories;
    text = (
      <div className="co-col">
        <h2 className="co-title">Your week is reviewed</h2>
        <p className="co-sub">
          {c.complete_days} of {c.total_days} days fully logged.{' '}
          {c.proposed.calories !== c.target_prev.calories ? (
            <>
              I suggest <span className="co-num">{fmtKcal(c.proposed.calories)}</span> kcal, {up ? 'up' : 'down'} from {fmtKcal(c.target_prev.calories)}.
            </>
          ) : c.changed ? (
            <>I suggest {c.proposed.protein} g protein, calories stay the same.</>
          ) : (
            <>No change to your targets.</>
          )}
        </p>
      </div>
    );
    buttons = (
      <div className="co-btns">
        <button type="button" className="co-btn pri block" onClick={() => setCheckinId(c.id)}>
          Open check-in
        </button>
      </div>
    );
  } else {
    const first = (state.checkins?.length ?? 0) === 0;
    text = (
      <div className="co-col">
        <p className="co-sub">
          {first
            ? `Your burn is a starting estimate until there is a week of your own data. First check-in ${state.next_checkin ? `${weekdayLong(state.next_checkin)} ${dayMonth(state.next_checkin)}` : 'next Monday'}.`
            : `All caught up. Next check-in ${state.next_checkin ? `${weekdayLong(state.next_checkin)} ${dayMonth(state.next_checkin)}` : 'next Monday'}.`}
        </p>
      </div>
    );
    buttons = (
      <div className="co-btns">
        <Link href="/coach" className="co-btn block">
          Open coach
        </Link>
      </div>
    );
  }

  return (
    <>
      <section className={`co-card accent co-home${calm ? ' calm' : ''}`} aria-label="Coach" style={{ marginTop: 20 }}>
        <div className="co-row sp wrap">
          <div className="co-row">
            <Target className="co-ico" style={{ color: 'var(--color-link)' }} />
            <span className="co-lbl">Coach</span>
            {c && !q && <span className="co-pill blue">Check-in ready</span>}
          </div>
          <StreakPill streak={state.streak} />
        </div>
        <div className="co-home-main">
          {text}
          {stats}
          {buttons}
        </div>
        {error && <p className="co-err" role="alert">{error}</p>}
        {q && c && (
          <>
            <div className="co-hr" />
            <div className="co-row sp">
              <span className="co-strong" style={{ fontSize: 14 }}>Your weekly check-in is ready</span>
              <button type="button" className="co-btn" onClick={() => setCheckinId(c.id)}>Open</button>
            </div>
          </>
        )}
        {!state.weighed_today && (
          <>
            <div className="co-hr" />
            <div className="co-row sp">
              <div className="co-col" style={{ gap: 0 }}>
                <span className="co-strong" style={{ fontSize: 14 }}>No weigh-in today</span>
                {state.last_weight && (
                  <span className="co-sm">
                    Last: {state.last_weight.weight_kg} kg on {weekdayLong(state.last_weight.date)} {dayMonth(state.last_weight.date)}
                  </span>
                )}
              </div>
              <button type="button" className="co-btn" onClick={onWeighIn}>Weigh in</button>
            </div>
          </>
        )}
      </section>
      {checkinId !== null && <CheckinSheet id={checkinId} onClose={() => setCheckinId(null)} onDay={setDayOpen} />}
      {dayOpen && <DayQuestionSheet date={dayOpen} onClose={() => setDayOpen(null)} />}
    </>
  );
}
