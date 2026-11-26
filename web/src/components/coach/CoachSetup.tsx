'use client';

// Turning coaching on (four short steps), and editing the goal later (three).
// Everything is checked and worked out by the server; this only collects it.

import { useState } from 'react';
import { Calendar, Check, Flame, Scale, Utensils } from 'lucide-react';
import { Seg } from '@/components/food/FoodSheet';
import {
  enableCoach,
  fmtKcal,
  previewCoach,
  publishCoach,
  updateCoachSettings,
  type Activity,
  type CoachPreview,
  type CoachState,
  type GoalType,
  type ProfileInput,
  type Sex,
} from '@/lib/coach';
import { CoachSheet } from './parts';

const PACES: Record<'lose' | 'gain', number[]> = { lose: [0.25, 0.5, 0.75], gain: [0.1, 0.25, 0.5] };
const ACTIVITIES: { value: Activity; label: string }[] = [
  { value: 'low', label: 'Mostly sitting' },
  { value: 'mid', label: 'Some walking' },
  { value: 'high', label: 'On my feet most of the day' },
];

function NumField({
  label,
  value,
  onChange,
  unit,
  hint,
  placeholder,
  decimal,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  unit: string;
  hint?: string;
  placeholder?: string;
  decimal?: boolean;
}) {
  const id = `co-${label.toLowerCase().replace(/\s+/g, '-')}`;
  return (
    <div className="co-field">
      <label className="co-lbl" htmlFor={id}>{label}</label>
      <div className="co-input">
        <input
          id={id}
          type="text"
          inputMode={decimal ? 'decimal' : 'numeric'}
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value.replace(decimal ? /[^0-9.]/g : /[^0-9]/g, '').slice(0, 5))}
        />
        <em>{unit}</em>
      </div>
      {hint && <p className="co-sm">{hint}</p>}
    </div>
  );
}

export default function CoachSetup({
  mode,
  state,
  onClose,
}: {
  mode: 'setup' | 'edit';
  state: CoachState;
  onClose: () => void;
}) {
  const p = state.profile;
  const edit = mode === 'edit';
  const total = edit ? 3 : 4;
  const [step, setStep] = useState(1);
  const [goal, setGoal] = useState<GoalType>(p.goal_type ?? 'lose');
  const [goalWeight, setGoalWeight] = useState(String(p.goal_weight_kg ?? state.targets.weight_kg ?? ''));
  const [pace, setPace] = useState<number>(p.pace_kg_week && p.pace_kg_week > 0 ? p.pace_kg_week : 0.5);
  const [sex, setSex] = useState<Sex | null>(p.sex);
  const [age, setAge] = useState(String(p.age ?? ''));
  const [height, setHeight] = useState(String(p.height_cm ?? ''));
  const [weight, setWeight] = useState(String(state.last_weight?.weight_kg ?? ''));
  const [activity, setActivity] = useState<Activity | null>(p.activity);
  const [preview, setPreview] = useState<CoachPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function chooseGoal(g: GoalType) {
    setGoal(g);
    if (g !== 'maintain' && !PACES[g].includes(pace)) setPace(g === 'lose' ? 0.5 : 0.25);
  }

  function profile(): ProfileInput | null {
    if (!sex || !activity) return null;
    const out: ProfileInput = {
      goal_type: goal,
      goal_weight_kg: goal === 'maintain' ? null : Number(goalWeight),
      pace_kg_week: goal === 'maintain' ? null : pace,
      sex,
      age: Number(age),
      height_cm: Number(height),
      activity,
    };
    if (!edit) out.weight_kg = Number(weight);
    return out;
  }

  function next() {
    setError('');
    if (step === 1) {
      if (goal !== 'maintain' && !goalWeight) return setError('Enter your goal weight.');
      return setStep(2);
    }
    if (step === 2) {
      const input = profile();
      if (!input) return setError(!sex ? 'Choose male or female.' : 'Choose how active your day is.');
      if (!age || !height || (!edit && !weight)) return setError('Fill in every box.');
      setBusy(true);
      previewCoach(input)
        .then((pv) => {
          setPreview(pv);
          setStep(3);
        })
        .catch((e: Error) => {
          setError(e.message);
          // The goal weight is on the first step: take the person back to it.
          if (/goal weight|pace/i.test(e.message)) setStep(1);
        })
        .finally(() => setBusy(false));
      return;
    }
    if (step === 3 && !edit) return setStep(4);
  }

  const [calories, setCalories] = useState<number | null>(null);
  async function finish(chosen?: number) {
    const input = profile();
    if (!input) return;
    setBusy(true);
    setError('');
    try {
      const next = edit
        ? await updateCoachSettings(input)
        : await enableCoach({ ...input, calories: chosen ?? calories ?? undefined });
      publishCoach(next);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const back = (
    <button type="button" className="co-btn" disabled={busy} onClick={() => { setError(''); setStep(step - 1); }}>
      Back
    </button>
  );
  const current = preview?.current.calories ?? state.targets.calories;
  const gap = preview ? preview.calories - current : 0;

  let foot;
  if (step < 3) {
    foot = (
      <div className="co-row">
        {step > 1 && back}
        <button type="button" className="co-btn pri tall grow" disabled={busy} onClick={next}>
          {busy ? 'Working it out…' : 'Next'}
        </button>
      </div>
    );
  } else if (step === 3 && edit) {
    foot = (
      <div className="co-row">
        {back}
        <button type="button" className="co-btn pri tall grow" disabled={busy} onClick={() => finish()}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    );
  } else if (step === 3 && preview) {
    foot = (
      <div className="co-btns">
        <button type="button" className="co-btn pri tall block" disabled={busy} onClick={() => { setCalories(preview.calories); next(); }}>
          Use {fmtKcal(preview.calories)} kcal
        </button>
        <div className="co-row">
          {back}
          {gap !== 0 && (
            <button type="button" className="co-btn grow" disabled={busy} onClick={() => { setCalories(current); next(); }}>
              Keep {fmtKcal(current)} for now
            </button>
          )}
        </div>
      </div>
    );
  } else {
    foot = (
      <div className="co-row">
        {back}
        <button type="button" className="co-btn pri tall grow" disabled={busy} onClick={() => finish()}>
          {busy ? 'Starting…' : 'Start coaching'}
        </button>
      </div>
    );
  }

  return (
    <CoachSheet
      eyebrow={`${edit ? 'Coach settings' : 'Coach setup'} · step ${step} of ${total}`}
      title={
        step === 1 ? 'What is the goal?' : step === 2 ? 'About you' : step === 3 ? (edit ? 'Check the change' : 'Your starting numbers') : 'How it works'
      }
      onClose={onClose}
      width={480}
      foot={foot}
    >
      <div className="co-steps" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <i key={i} className={i < step ? 'on' : ''} />
        ))}
      </div>

      {step === 1 && (
        <>
          <Seg<GoalType>
            primary
            label="Goal"
            value={goal}
            onChange={chooseGoal}
            options={[
              { value: 'lose', label: 'Lose' },
              { value: 'maintain', label: 'Maintain' },
              { value: 'gain', label: 'Gain' },
            ]}
          />
          {goal === 'maintain' ? (
            <p className="co-sub">The coach will find the calories that hold your weight where it is.</p>
          ) : (
            <>
              <NumField label="Goal weight" value={goalWeight} onChange={setGoalWeight} unit="kg" decimal placeholder="e.g. 75" />
              <div className="co-field">
                <span className="co-lbl">Pace, kg a week</span>
                <Seg<string>
                  primary
                  label="Pace"
                  value={String(pace)}
                  onChange={(v) => setPace(Number(v))}
                  options={PACES[goal].map((v) => ({ value: String(v), label: `${v} kg` }))}
                />
                <p className="co-sm">
                  {pace} kg a week means eating about {Math.round((pace * 7700) / 7 / 50) * 50} kcal{' '}
                  {goal === 'lose' ? 'under' : 'over'} what you burn each day.
                </p>
              </div>
            </>
          )}
          <p className="co-sm">You can change this any time.</p>
        </>
      )}

      {step === 2 && (
        <>
          <p className="co-sub">Only for the starting estimate. After 2 to 3 weeks your own weigh-ins and food replace it.</p>
          <div className="co-field">
            <span className="co-lbl">Sex</span>
            <Seg<Sex>
              primary
              label="Sex"
              value={(sex ?? '') as Sex}
              onChange={setSex}
              options={[
                { value: 'male', label: 'Male' },
                { value: 'female', label: 'Female' },
              ]}
            />
          </div>
          <div className="co-stats two">
            <NumField label="Age" value={age} onChange={setAge} unit="years" />
            <NumField label="Height" value={height} onChange={setHeight} unit="cm" decimal />
          </div>
          {!edit && (
            <NumField
              label="Weight now"
              value={weight}
              onChange={setWeight}
              unit="kg"
              decimal
              hint={
                state.last_weight
                  ? `Filled in from your last weigh-in. Change it if it is out of date: it is saved as today's weigh-in.`
                  : `Saved as today's weigh-in.`
              }
            />
          )}
          <div className="co-field">
            <span className="co-lbl">Outside the gym, your day is</span>
            <div className="co-choice" role="radiogroup" aria-label="Everyday activity">
              {ACTIVITIES.map((a) => (
                <button key={a.value} type="button" role="radio" aria-checked={activity === a.value} className={activity === a.value ? 'on' : ''} onClick={() => setActivity(a.value)}>
                  {a.label}
                  {activity === a.value && <Check className="co-ico" />}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {step === 3 && preview && !edit && (
        <>
          <p className="co-sub">An estimate for the first weeks, from your height, weight, age and activity.</p>
          <div className="co-card flat" style={{ padding: 16 }}>
            <span className="co-lbl">Estimated burn</span>
            <span className="co-big">{fmtKcal(preview.estimate_tdee)}</span>
            <span className="co-unit">kcal a day</span>
          </div>
          <div className="co-card accent">
            <div className="co-row sp">
              <div className="co-col">
                <span className="co-strong">Calories</span>
                <span className="co-sm">
                  {goal === 'maintain' ? 'The same as your burn' : `Burn ${goal === 'lose' ? 'minus' : 'plus'} ${Math.round((pace * 7700) / 7 / 50) * 50}`}
                </span>
              </div>
              <span className="co-big">{fmtKcal(preview.calories)}</span>
            </div>
            <div className="co-hr" />
            <div className="co-row sp">
              <div className="co-col">
                <span className="co-strong">Protein</span>
                <span className="co-sm">Kept from your current goal</span>
              </div>
              <span className="co-big">
                {preview.current.protein}
                <span className="co-unit"> g</span>
              </span>
            </div>
          </div>
          {preview.floored && <p className="co-sm">{fmtKcal(preview.calories)} kcal is the lowest the coach will suggest.</p>}
          {gap !== 0 && (
            <div className="co-note">
              <p>
                Your current goal is {fmtKcal(current)} kcal, {fmtKcal(Math.abs(gap))} {gap > 0 ? 'under' : 'over'} this.
                {goal === 'lose' && gap >= 300 ? ' A gap that big is hard to keep up, and easy to under-log.' : ''}
              </p>
            </div>
          )}
        </>
      )}

      {step === 3 && preview && edit && (
        <>
          <div className="co-card accent">
            <div className="co-row sp">
              <div className="co-col">
                <span className="co-strong">Calories</span>
                <span className="co-sm">
                  {state.tdee?.source === 'calculated' ? 'From your calculated burn' : 'From your starting estimate'} of {fmtKcal(preview.tdee)}
                </span>
              </div>
              <span className="co-big">{fmtKcal(preview.calories)}</span>
            </div>
          </div>
          <p className="co-sub">
            {preview.calories === state.targets.calories
              ? `Your calories stay at ${fmtKcal(state.targets.calories)} kcal. The goal and your details are updated.`
              : `Saving sets your calories to ${fmtKcal(preview.calories)} kcal now (they are ${fmtKcal(state.targets.calories)}).`}
          </p>
          {preview.floored && <p className="co-sm">{fmtKcal(preview.calories)} kcal is the lowest the coach will suggest.</p>}
        </>
      )}

      {step === 4 && (
        <>
          <p className="co-sub">Three things keep the numbers honest.</p>
          <div className="co-col" style={{ gap: 16 }}>
            <div className="co-li">
              <span className="b"><Scale /></span>
              <div><strong>Weigh in most mornings</strong><p className="co-sm">Home offers it with one tap. Four or more a week is enough.</p></div>
            </div>
            <div className="co-li">
              <span className="b"><Utensils /></span>
              <div><strong>Log every meal</strong><p className="co-sm">If a day looks short, the coach asks the next morning. Days you can&rsquo;t remember are left out.</p></div>
            </div>
            <div className="co-li">
              <span className="b"><Calendar /></span>
              <div><strong>Check in on Mondays</strong><p className="co-sm">The coach reviews your week and suggests targets. Nothing changes until you accept.</p></div>
            </div>
            <div className="co-li">
              <span className="b"><Flame /></span>
              <div><strong>Your streak changes</strong><p className="co-sm">It counts fully logged days only, and starts again from today.</p></div>
            </div>
          </div>
        </>
      )}

      {error && <p className="co-err" role="alert">{error}</p>}
    </CoachSheet>
  );
}
