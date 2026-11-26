'use client';

// "Did you log everything?" for one past day that looks short, has nothing
// logged, or was left out earlier.

import { useEffect, useState } from 'react';
import { MEAL_LABELS } from '@/components/food/FoodSheet';
import {
  answerCoachDay,
  fmtKcal,
  fullDay,
  getCoachDay,
  publishCoach,
  weekdayLong,
  type DayQuestion,
} from '@/lib/coach';
import { CoachSheet } from './parts';

const MAIN = ['breakfast', 'lunch', 'dinner'];

export default function DayQuestionSheet({ date, onClose }: { date: string; onClose: () => void }) {
  const [day, setDay] = useState<DayQuestion | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    getCoachDay(date)
      .then((d) => live && setDay(d))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [date]);

  async function answer(a: 'complete' | 'skip') {
    setBusy(true);
    setError('');
    try {
      publishCoach(await answerCoachDay(date, a));
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const weekday = weekdayLong(date);
  return (
    <CoachSheet eyebrow={`Coach · ${fullDay(date)}`} title="Did you log everything?" onClose={onClose} width={460}>
      {!day && !error && <div className="skeleton" style={{ height: 260, borderRadius: 10 }} />}
      {day && (
        <>
          <div className="co-col" style={{ gap: 6 }}>
            {day.meals.map((m) =>
              m.count > 0 ? (
                <div key={m.type} className="co-meal">
                  {MEAL_LABELS[m.type]}
                  <span>
                    {fmtKcal(m.kcal)} kcal · {m.count} {m.count === 1 ? 'food' : 'foods'}
                  </span>
                </div>
              ) : (
                <div key={m.type} className={`co-meal none${MAIN.includes(m.type) ? ' main' : ''}`}>
                  {MEAL_LABELS[m.type]}
                  <span>Nothing logged</span>
                </div>
              )
            )}
          </div>
          <div className="co-row sp">
            <div className="co-col">
              <span className="co-lbl">Logged</span>
              <span className="co-mid">
                {fmtKcal(day.kcal)} <span className="co-unit">kcal</span>
              </span>
            </div>
            <div className="co-col" style={{ textAlign: 'right' }}>
              <span className="co-lbl">A usual full day</span>
              <span className="co-mid">
                {fmtKcal(day.usual)} <span className="co-unit">kcal</span>
              </span>
            </div>
          </div>
          {day.status === 'skipped' && <p className="co-sm">This day is left out at the moment. You can still change that.</p>}
          <div className="co-hr" />
          <div className="co-btns">
            {/* A full page load, like the "+" menu: Journal opens Add food from the address. */}
            <a className="co-btn pri tall block" href={`/journal?date=${date}&addFood=${day.suggest_meal}`}>
              Log what I ate
            </a>
            <p className="co-sm" style={{ textAlign: 'center' }}>
              Opens Add food for {weekday} {MEAL_LABELS[day.suggest_meal].toLowerCase()}.
            </p>
            {day.can_complete && (
              <button type="button" className="co-btn two block" disabled={busy} onClick={() => answer('complete')}>
                <span>That was everything</span>
                <span>
                  {weekday} counts as a full day at {fmtKcal(day.kcal)} kcal.
                </span>
              </button>
            )}
            {day.status !== 'skipped' && (
              <button type="button" className="co-btn two block" disabled={busy} onClick={() => answer('skip')}>
                <span>Don&rsquo;t remember</span>
                <span>{weekday} is left out of the maths and the streak.</span>
              </button>
            )}
          </div>
        </>
      )}
      {error && <p className="co-err" role="alert">{error}</p>}
    </CoachSheet>
  );
}
