'use client';

// The one-time "New: AI Smart Coach" offer. It shows once per person; either
// answer (or closing it) marks it seen, and Settings has the switch afterwards.

import { useEffect, useState } from 'react';
import { Calendar, HelpCircle, Scale } from 'lucide-react';
import { dismissCoachOffer, publishCoach, useCoach } from '@/lib/coach';
import { CoachSheet } from './parts';
import CoachSetup from './CoachSetup';

export function OfferPoints() {
  return (
    <div className="co-col" style={{ gap: 14 }}>
      <div className="co-li">
        <span className="b"><Scale /></span>
        <div><strong>Works out what you really burn</strong><p className="co-sm">From your weigh-ins and what you eat, not a guess from height and weight.</p></div>
      </div>
      <div className="co-li">
        <span className="b"><HelpCircle /></span>
        <div><strong>Asks about half-logged days</strong><p className="co-sm">If a day looks short it asks you the next morning, instead of counting it as a low day.</p></div>
      </div>
      <div className="co-li">
        <span className="b"><Calendar /></span>
        <div><strong>A check-in every Monday</strong><p className="co-sm">It reviews your week and suggests calories and protein. You accept or keep your own.</p></div>
      </div>
    </div>
  );
}

export default function CoachOffer() {
  const state = useCoach();
  const [stage, setStage] = useState<'idle' | 'offer' | 'setup'>('idle');
  // Read on the first render: the pages strip their ?addFood=1 style params straight after.
  // Once answered it never comes back on this page, even before the server has confirmed.
  const [answered, setAnswered] = useState(false);
  const [openedForATask] = useState(() => typeof window !== 'undefined' && window.location.search !== '');

  useEffect(() => {
    // Never on top of a page that was opened to do something ("+" menu, widgets)
    // or of another sheet. It waits for the next plain page load instead.
    if (!state?.offer || stage !== 'idle' || openedForATask || answered) return;
    if (document.querySelector('[role="dialog"]')) return;
    setStage('offer');
  }, [state, stage, openedForATask, answered]);

  function seen() {
    setAnswered(true);
    dismissCoachOffer().then(publishCoach).catch(() => {});
  }

  if (!state) return null;
  if (stage === 'setup') return <CoachSetup mode="setup" state={state} onClose={() => setStage('idle')} />;
  if (stage !== 'offer' || !state.offer) return null;

  return (
    <CoachSheet
      eyebrow={<span className="co-pill blue" style={{ marginBottom: 6 }}>New in Dashki</span>}
      title="AI Smart Coach"
      onClose={() => { seen(); setStage('idle'); }}
      width={520}
      foot={
        <div className="co-btns">
          <button type="button" className="co-btn pri tall block" onClick={() => { seen(); setStage('setup'); }}>
            Set up coaching
          </button>
          <button type="button" className="co-btn block" onClick={() => { seen(); setStage('idle'); }}>
            No thanks
          </button>
        </div>
      }
    >
      <p className="co-sub">An optional coach that sets your calories from what your body is really doing.</p>
      <OfferPoints />
      <div className="co-note"><p>If you say no, nothing in your app changes. You can turn it on later in Settings.</p></div>
    </CoachSheet>
  );
}
