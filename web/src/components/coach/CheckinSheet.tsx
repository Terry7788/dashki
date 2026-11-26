'use client';

// One weekly check-in: the week, the numbers, what the coach saw, and the
// proposed targets with Accept / Keep. Past check-ins open here read-only.

import { useCallback, useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useIsNarrow } from '@/lib/useIsNarrow';
import { useSocketEvent } from '@/lib/useSocketEvent';
import { dayMonth, decideCheckin, fmtKcal, getCheckin, publishCoach, weekRange, type CheckinDetail } from '@/lib/coach';
import { CoachSheet, WeekStrip } from './parts';

const CONFIDENCE: Record<string, string> = {
  none: 'not enough data',
  low: 'confidence low',
  medium: 'confidence medium',
  high: 'confidence high',
};

type DecideProps = { c: CheckinDetail; busy: boolean; decide: (d: 'accept' | 'keep') => void };

/** Accept / Keep. Beside the proposal on wide screens; pinned to the bottom of the sheet on phones. */
function Decide({ c, busy, decide }: DecideProps) {
  const calChanged = c.proposed.calories !== c.target_prev.calories;
  if (!c.changed) {
    return (
      <button type="button" className="co-btn pri tall block" disabled={busy} onClick={() => decide('keep')}>
        OK, keep my targets
      </button>
    );
  }
  return (
    <div className="co-btns">
      <button type="button" className="co-btn pri tall block" disabled={busy} onClick={() => decide('accept')}>
        {calChanged ? `Accept ${fmtKcal(c.proposed.calories)} kcal` : `Accept ${c.proposed.protein} g protein`}
      </button>
      <button type="button" className="co-btn block" disabled={busy} onClick={() => decide('keep')}>
        Keep {calChanged ? fmtKcal(c.target_prev.calories) : `${c.target_prev.protein} g`}
      </button>
      <p className="co-sm" style={{ textAlign: 'center' }}>Nothing changes until you choose.</p>
    </div>
  );
}

function Proposal({ c, busy, decide, withButtons }: DecideProps & { withButtons: boolean }) {
  const calChanged = c.proposed.calories !== c.target_prev.calories;
  const proChanged = c.proposed.protein !== c.target_prev.protein;
  const g = c.data.goal;
  const open = c.decision === null;
  const paceLine =
    g.type === 'maintain'
      ? 'To hold your weight'
      : `For ${g.pace_kg_week} kg a week ${g.type === 'lose' ? 'down' : 'up'}`;

  return (
    <div className="co-card accent">
      <span className="co-lbl">{open ? 'Proposed for this week' : 'What was proposed'}</span>
      <div className="co-row sp wrap">
        <div className="co-col">
          <span className="co-strong">Calories</span>
          <span className="co-sm">{calChanged ? paceLine : 'No change'}</span>
        </div>
        <div className="co-row" style={{ flex: 'none', marginLeft: 'auto' }}>
          {calChanged && (
            <>
              <span className="co-num" style={{ color: 'var(--color-muted-foreground)', textDecoration: 'line-through' }}>
                {fmtKcal(c.target_prev.calories)}
              </span>
              <ArrowRight className="co-ico" aria-label="to" />
            </>
          )}
          <span className="co-big">{fmtKcal(c.proposed.calories)}</span>
        </div>
      </div>
      <div className="co-hr" />
      <div className="co-row sp">
        <div className="co-col">
          <span className="co-strong">Protein</span>
          <span className="co-sm">{proChanged ? `Was ${c.target_prev.protein} g` : 'No change'}</span>
        </div>
        <span className="co-big">
          {c.proposed.protein}
          <span className="co-unit"> g</span>
        </span>
      </div>
      {g.date && g.weight_kg !== null && (
        <>
          <div className="co-hr" />
          <p className="co-sm">
            Goal {g.weight_kg} kg, {g.remaining_kg} kg to go. At this pace around {dayMonth(g.date)}.
          </p>
        </>
      )}
      {open ? (
        withButtons && <Decide c={c} busy={busy} decide={decide} />
      ) : (
        <p className="co-sub">
          {c.decision === 'accepted'
            ? 'You accepted this.'
            : c.decision === 'kept'
            ? c.changed
              ? `You kept ${fmtKcal(c.target_prev.calories)} kcal.`
              : 'Your targets stayed the same.'
            : 'This check-in was not answered, so nothing changed.'}
        </p>
      )}
    </div>
  );
}

export default function CheckinSheet({
  id,
  onClose,
  onDay,
}: {
  id: number;
  onClose: () => void;
  /** Open the "did you log everything?" question for a day of this week. */
  onDay?: (date: string) => void;
}) {
  const [c, setC] = useState<CheckinDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const narrow = useIsNarrow(700);

  const load = useCallback(() => {
    getCheckin(id)
      .then(setC)
      .catch((e: Error) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);
  // The observations arrive a few seconds after the numbers; a late answer about a day changes both.
  useSocketEvent('coach-updated', load);

  async function decide(decision: 'accept' | 'keep') {
    setBusy(true);
    setError('');
    try {
      publishCoach(await decideCheckin(id, decision));
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const e = c?.data.expenditure;
  const rate = e?.kg_per_week;
  return (
    <CoachSheet
      eyebrow="Coach · weekly check-in"
      title={c ? weekRange(c.data.days[0].date, c.week_end) : 'Check-in'}
      onClose={onClose}
      width={880}
      side={c ? <Proposal c={c} busy={busy} decide={decide} withButtons={!narrow} /> : undefined}
      foot={c && narrow && c.decision === null ? <Decide c={c} busy={busy} decide={decide} /> : undefined}
    >
      {!c && !error && <div className="skeleton" style={{ height: 320, borderRadius: 10 }} />}
      {c && e && (
        <>
          <div className="co-col" style={{ gap: 8 }}>
            <div className="co-row sp wrap">
              <span className="co-lbl">Your week</span>
              <span className="co-sm">
                {c.complete_days} of {c.total_days} days complete
              </span>
            </div>
            <WeekStrip days={c.data.days} long={!narrow} onDay={c.decision === null ? onDay : undefined} />
            {c.decision === null && onDay && c.data.days.some((d) => d.status === 'short' || d.status === 'empty') && (
              <p className="co-sm">Tap a day with a question mark to say what happened. It is left out until you do.</p>
            )}
          </div>

          <div className="co-col" style={{ gap: 8 }}>
            <div className="co-row sp wrap">
              <span className="co-lbl">The numbers</span>
              <span className="co-sm">
                Last {c.data.window.days} days: {e.complete_days} full, {e.weigh_ins} {e.weigh_ins === 1 ? 'weigh-in' : 'weigh-ins'} · {CONFIDENCE[e.confidence]}
              </span>
            </div>
            <div className="co-stats">
              <div className="co-card flat">
                <span className="co-lbl">Ate</span>
                <span className="co-mid">{e.avg_intake !== null ? fmtKcal(e.avg_intake) : '–'}</span>
                <span className="co-unit">kcal, full days</span>
              </div>
              <div className="co-card flat">
                <span className="co-lbl">Weight</span>
                <span className="co-mid">
                  {rate === null || rate === undefined ? '–' : `${rate > 0 ? '+' : rate < 0 ? '−' : ''}${Math.abs(rate).toFixed(1)}`}
                </span>
                <span className="co-unit">kg a week</span>
              </div>
              <div className="co-card flat">
                <span className="co-lbl">Your burn</span>
                <span className="co-mid">{fmtKcal(e.tdee)}</span>
                <span className="co-unit">kcal a day</span>
              </div>
            </div>
          </div>

          <div className="co-col" style={{ gap: 8 }}>
            <span className="co-lbl">What I saw</span>
            <div className="co-note">
              {c.summary.map((p, i) => (
                <p key={`s${i}`}>{p}</p>
              ))}
              {c.observations.map((p, i) => (
                <p key={`o${i}`}>{p}</p>
              ))}
              {c.note_state === 'pending' && (
                <p className="co-sm" role="status">Reading what you ate this week…</p>
              )}
            </div>
          </div>
        </>
      )}
      {error && <p className="co-err" role="alert">{error}</p>}
    </CoachSheet>
  );
}
