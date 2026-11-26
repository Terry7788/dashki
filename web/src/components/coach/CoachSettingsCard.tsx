'use client';

// Settings: turn the AI Smart Coach on or off, and change the goal.

import Link from 'next/link';
import { useState } from 'react';
import { Target } from 'lucide-react';
import { CardShell } from '@/components/ui';
import { disableCoach, fmtKcal, publishCoach, type CoachState } from '@/lib/coach';
import CoachSetup from './CoachSetup';

export default function CoachSettingsCard({ state }: { state: CoachState }) {
  const [sheet, setSheet] = useState<'setup' | 'edit' | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function turnOff() {
    setBusy(true);
    setError('');
    try {
      publishCoach(await disableCoach());
      setConfirm(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const g = state.goal;
  const goalText = !g
    ? ''
    : g.type === 'maintain'
    ? 'Maintain'
    : `${g.type === 'lose' ? 'Lose' : 'Gain'} · ${g.weight_kg} kg · ${g.pace_kg_week} kg a week`;

  return (
    <CardShell
      title="AI Smart Coach"
      icon={<Target style={{ width: 14, height: 14, strokeWidth: 2.25 }} />}
      hint={state.enabled ? <span className="co-pill blue">On</span> : <span className="co-pill dim">Off</span>}
    >
      <div className="co-col" style={{ gap: 12 }}>
        <p className="co-sub">
          Sets your calories and protein from your weigh-ins and what you eat, with a check-in every Monday.
        </p>
        {!state.enabled ? (
          <button type="button" className="co-btn pri" style={{ alignSelf: 'flex-start' }} onClick={() => setSheet('setup')}>
            Set up coaching
          </button>
        ) : (
          <>
            <div className="co-list">
              <button type="button" onClick={() => setSheet('edit')}>
                <span>
                  <strong>Goal and pace</strong>
                  <small>{goalText}</small>
                </span>
                <span className="co-link" style={{ minHeight: 24 }}>Change</span>
              </button>
              <Link href="/coach">
                <span>
                  <strong>Check-ins</strong>
                  <small>Every Monday, for the week before</small>
                </span>
                <span className="co-link" style={{ minHeight: 24 }}>Open coach</span>
              </Link>
            </div>
            {!confirm ? (
              <button type="button" className="co-btn" style={{ alignSelf: 'flex-start' }} onClick={() => setConfirm(true)}>
                Turn coaching off
              </button>
            ) : (
              <div className="co-note" role="group" aria-label="Turn coaching off?">
                <p>
                  Turn coaching off? Your goals go back to {fmtKcal(state.restore?.calories ?? state.targets.calories)} kcal and{' '}
                  {state.restore?.protein ?? state.targets.protein} g protein, and the old streak comes back. Your weigh-ins,
                  food and past check-ins are kept.
                </p>
                <div className="co-row wrap">
                  <button type="button" className="co-btn danger" disabled={busy} onClick={turnOff}>
                    {busy ? 'Turning off…' : 'Turn off'}
                  </button>
                  <button type="button" className="co-btn" disabled={busy} onClick={() => setConfirm(false)}>
                    Keep it on
                  </button>
                </div>
              </div>
            )}
          </>
        )}
        {error && <p className="co-err" role="alert">{error}</p>}
      </div>
      {sheet && <CoachSetup mode={sheet} state={state} onClose={() => setSheet(null)} />}
    </CardShell>
  );
}
