// server/src/coach.test.ts
//
// Run via `npm test` (tsc → node --test dist/*.test.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from './journey';
import {
  buildCheckin,
  calorieFloor,
  checkinWeekFor,
  classifyDay,
  completeStreak,
  computeExpenditure,
  dateRange,
  emptyMeals,
  estimateTdee,
  goalDate,
  isIsoDate,
  looksShort,
  mondayOf,
  proteinSuggestion,
  summaryText,
  targetCalories,
  trendSeries,
  usualIntake,
  weekdayIndex,
  weightSlope,
  type Answer,
  type DayLog,
  type MealType,
  type WeightPoint,
} from './coach';

function day(date: string, meals: Partial<Record<MealType, number>>, proteinShare = 0.06): DayLog {
  const m = emptyMeals();
  let kcal = 0;
  let protein = 0;
  for (const [k, v] of Object.entries(meals) as [MealType, number][]) {
    m[k] = { kcal: v, protein: Math.round(v * proteinShare), count: 1 };
    kcal += v;
    protein += m[k].protein;
  }
  return { date, kcal, protein, meals: m };
}
const full = (date: string, kcal = 2200) =>
  day(date, { breakfast: kcal * 0.2, lunch: kcal * 0.3, dinner: kcal * 0.4, snack: kcal * 0.1 });

// ─── Dates ───────────────────────────────────────────────────────────────────

test('isIsoDate — accepts real dates only', () => {
  assert.equal(isIsoDate('2026-11-30'), true);
  assert.equal(isIsoDate('2026-02-30'), false);
  assert.equal(isIsoDate('2026-1-3'), false);
  assert.equal(isIsoDate(20261130), false);
  assert.equal(isIsoDate(undefined), false);
});

test('weekdayIndex / mondayOf — Monday is 0', () => {
  assert.equal(weekdayIndex('2026-11-30'), 0); // a Monday
  assert.equal(weekdayIndex('2026-11-29'), 6); // Sunday
  assert.equal(mondayOf('2026-11-30'), '2026-11-30');
  assert.equal(mondayOf('2026-12-03'), '2026-11-30');
  assert.equal(mondayOf('2026-11-29'), '2026-11-23');
});

test('mondayOf — across the DST change and the new year', () => {
  assert.equal(mondayOf('2026-10-04'), '2026-09-28'); // AU DST starts 4 Oct 2026
  assert.equal(mondayOf('2027-01-01'), '2026-12-28');
});

test('dateRange — inclusive', () => {
  assert.deepEqual(dateRange('2026-11-29', '2026-12-01'), ['2026-11-29', '2026-11-30', '2026-12-01']);
  assert.deepEqual(dateRange('2026-12-02', '2026-12-01'), []);
});

// ─── Starting numbers ────────────────────────────────────────────────────────

test('estimateTdee — Mifflin-St Jeor times activity', () => {
  // 10*83.4 + 6.25*178 - 5*30 + 5 = 1801.5; × 1.5 = 2702 → 2700
  assert.equal(estimateTdee({ sex: 'male', age: 30, height_cm: 178, weight_kg: 83.4, activity: 'mid' }), 2700);
  // 10*53 + 6.25*160 - 5*28 - 161 = 1229; × 1.4 = 1720.6 → 1720
  assert.equal(estimateTdee({ sex: 'female', age: 28, height_cm: 160, weight_kg: 53, activity: 'low' }), 1720);
});

test('targetCalories — pace, rounding and the floor', () => {
  assert.deepEqual(targetCalories(2560, 'lose', 0.5, 'male'), { calories: 2000, floored: false });
  assert.deepEqual(targetCalories(2560, 'maintain', 0, 'male'), { calories: 2550, floored: false });
  assert.deepEqual(targetCalories(2500, 'gain', 0.25, 'male'), { calories: 2800, floored: false });
  assert.deepEqual(targetCalories(1700, 'lose', 0.75, 'female'), { calories: 1200, floored: true });
  assert.deepEqual(targetCalories(1900, 'lose', 0.75, 'male'), { calories: 1500, floored: true });
  assert.equal(calorieFloor(null), 1200);
});

test('proteinSuggestion — leaves a sensible target alone', () => {
  assert.equal(proteinSuggestion(150, 'lose', 75, 82), 150); // 2.0 g/kg of goal weight
  assert.equal(proteinSuggestion(120, 'lose', 53, 55), 120); // 2.26 g/kg
  assert.equal(proteinSuggestion(60, 'lose', 75, 82), 150); // far too low
  assert.equal(proteinSuggestion(300, 'maintain', null, 70), 140); // far too high
  assert.equal(proteinSuggestion(100, 'maintain', null, null), 100); // nothing to go on
});

// ─── Which days count ────────────────────────────────────────────────────────

test('usualIntake — falls back to the target until there are 5 good days', () => {
  const today = '2026-12-10';
  const days = [1, 2, 3, 4].map((i) => full(addDays(today, -i), 2300));
  assert.equal(usualIntake(days, 1950, today), 1950);
  days.push(full(addDays(today, -5), 2100));
  assert.equal(usualIntake(days, 1950, today), 2300);
});

test('usualIntake — ignores partial days, today and old days', () => {
  const today = '2026-12-10';
  const days = [1, 2, 3, 4, 5].map((i) => full(addDays(today, -i), 2200));
  days.push(day(addDays(today, -6), { breakfast: 400 })); // partial
  days.push(full(today, 5000)); // today
  days.push(full(addDays(today, -40), 9000)); // too old
  assert.equal(usualIntake(days, 2000, today), 2200);
});

test('usualIntake — learns from days the person confirmed were everything', () => {
  const today = '2026-12-10';
  const days = [1, 2, 3, 4, 5].map((i) => full(addDays(today, -i), 1400)); // target 2,600: all under 60%
  assert.equal(usualIntake(days, 2600, today), 2600);
  const confirmed = new Set(days.map((d) => d.date));
  assert.equal(usualIntake(days, 2600, today, confirmed), 1400);
  assert.equal(looksShort(days[0], 1400), false);
});

test('looksShort — far under the usual', () => {
  assert.equal(looksShort(day('2026-12-01', { breakfast: 420, lunch: 470 }), 2200), true);
  assert.equal(looksShort(day('2026-12-01', { breakfast: 300, lunch: 400, dinner: 500 }), 2200), true);
});

test('looksShort — no dinner and clearly under', () => {
  assert.equal(looksShort(day('2026-12-01', { breakfast: 700, lunch: 900 }), 2200), true); // 1600 < 1760
  assert.equal(looksShort(day('2026-12-01', { breakfast: 900, lunch: 1100 }), 2200), false); // 2000, big lunch
});

test('looksShort — a normal day, and a skipped breakfast, are fine', () => {
  assert.equal(looksShort(full('2026-12-01', 2200), 2200), false);
  assert.equal(looksShort(day('2026-12-01', { lunch: 800, dinner: 900 }), 2200), false); // 1700, only breakfast missing
  assert.equal(looksShort(day('2026-12-01', { dinner: 1500 }), 2200), true); // two mains missing, 1500 < 1760
});

test('classifyDay — every status', () => {
  const ctx = { today: '2026-12-05', startDate: '2026-12-01', usual: 2200 };
  const short = day('2026-12-02', { breakfast: 420, lunch: 470 });
  assert.equal(classifyDay('2026-11-30', full('2026-11-30'), undefined, ctx), 'off');
  assert.equal(classifyDay('2026-12-06', undefined, undefined, ctx), 'off');
  assert.equal(classifyDay('2026-12-05', undefined, undefined, ctx), 'today');
  assert.equal(classifyDay('2026-12-03', undefined, undefined, ctx), 'empty');
  assert.equal(classifyDay('2026-12-03', undefined, 'skip', ctx), 'skipped');
  assert.equal(classifyDay('2026-12-03', undefined, 'complete', ctx), 'empty'); // nothing logged can't be complete
  assert.equal(classifyDay('2026-12-02', short, undefined, ctx), 'short');
  assert.equal(classifyDay('2026-12-02', short, 'complete', ctx), 'complete');
  assert.equal(classifyDay('2026-12-02', short, 'skip', ctx), 'skipped');
  assert.equal(classifyDay('2026-12-04', full('2026-12-04'), undefined, ctx), 'complete');
});

test('classifyDay — "Don\'t remember" stops applying once the day is filled in', () => {
  const ctx = { today: '2026-12-05', startDate: '2026-12-01', usual: 2200 };
  assert.equal(classifyDay('2026-12-04', full('2026-12-04'), 'skip', ctx), 'complete');
});

test('completeStreak — stops at the first day that does not count', () => {
  const status: Record<string, 'complete' | 'short' | 'skipped'> = {
    '2026-12-04': 'complete',
    '2026-12-03': 'complete',
    '2026-12-02': 'skipped',
    '2026-12-01': 'complete',
  };
  const of = (d: string) => status[d] ?? 'off';
  assert.deepEqual(completeStreak(of, '2026-12-05', '2026-12-01', false), { days: 2, today: false });
  assert.deepEqual(completeStreak(of, '2026-12-05', '2026-12-01', true), { days: 3, today: true });
});

test('completeStreak — never reaches back before coaching started', () => {
  const of = () => 'complete' as const;
  assert.deepEqual(completeStreak(of, '2026-12-05', '2026-12-03', false), { days: 2, today: false });
  assert.deepEqual(completeStreak(of, '2026-12-03', '2026-12-03', false), { days: 0, today: false });
});

test('completeStreak — an unanswered short yesterday breaks it', () => {
  const of = (d: string) => (d === '2026-12-04' ? ('short' as const) : ('complete' as const));
  assert.deepEqual(completeStreak(of, '2026-12-05', '2026-12-01', true), { days: 1, today: true });
});

// ─── Weight ──────────────────────────────────────────────────────────────────

test('trendSeries — starts at the first weigh-in and smooths', () => {
  const s = trendSeries([
    { date: '2026-12-02', weight_kg: 84 },
    { date: '2026-12-01', weight_kg: 83 },
  ]);
  assert.deepEqual(s.map((p) => p.date), ['2026-12-01', '2026-12-02']);
  assert.equal(s[0].trend_kg, 83);
  assert.equal(s[1].trend_kg, 83.15);
});

test('trendSeries — a gap moves the trend as far as daily steps would', () => {
  const s = trendSeries([
    { date: '2026-12-01', weight_kg: 80 },
    { date: '2026-12-11', weight_kg: 81 },
  ]);
  // 1 - 0.85^10 = 0.803
  assert.equal(s[1].trend_kg, 80.8);
  assert.deepEqual(trendSeries([]), []);
});

test('trendSeries — keeps up with a steady loss instead of trailing it', () => {
  const s = trendSeries(steadyWeights('2026-11-02', 42, 83.4, -0.05));
  const last = s[s.length - 1];
  assert.ok(Math.abs(last.trend_kg - last.weight_kg) < 0.1, `trend ${last.trend_kg} vs scale ${last.weight_kg}`);
});

test('trendSeries — one odd reading barely moves it', () => {
  const w = steadyWeights('2026-11-02', 14, 80, 0);
  w.push({ date: '2026-11-16', weight_kg: 81.5 });
  const s = trendSeries(w);
  assert.ok(s[s.length - 1].trend_kg < 80.3);
});

test('weightSlope — needs 3 weigh-ins over 5 days or more', () => {
  const w = (d: number, kg: number): WeightPoint => ({ date: addDays('2026-12-01', d), weight_kg: kg });
  assert.equal(weightSlope([w(0, 83), w(6, 82.7)]), null);
  assert.equal(weightSlope([w(0, 83), w(1, 82.9), w(4, 82.8)]), null);
  const slope = weightSlope([w(0, 83), w(7, 82.7), w(14, 82.4)]) as number;
  assert.ok(Math.abs(slope * 7 + 0.3) < 1e-9);
  assert.equal(weightSlope([w(0, 83), w(3, 83), w(6, 83)]), 0);
});

// ─── Burn ────────────────────────────────────────────────────────────────────

function steadyWeights(start: string, n: number, from: number, perDay: number, every = 1): WeightPoint[] {
  const out: WeightPoint[] = [];
  for (let i = 0; i < n; i += every) out.push({ date: addDays(start, i), weight_kg: from + perDay * i });
  return out;
}

test('computeExpenditure — intake minus the weight change', () => {
  // 2,230 kcal a day and losing 0.3 kg a week: 2230 + 0.3*7700/7 = 2560
  const days = dateRange('2026-11-09', '2026-11-29').map((d) => full(d, 2230));
  const e = computeExpenditure({
    completeDays: days,
    weights: steadyWeights('2026-11-09', 21, 83, -0.3 / 7),
    windowDays: 21,
    prior: 2560,
  });
  assert.equal(e.confidence, 'high');
  assert.equal(e.raw, 2560);
  assert.equal(e.tdee, 2560);
  assert.equal(e.avg_intake, 2230);
  assert.equal(e.kg_per_week, -0.3);
});

test('computeExpenditure — blends with the previous belief by confidence', () => {
  const days = dateRange('2026-11-23', '2026-11-27').map((d) => full(d, 2230)); // 5 full days
  const weights = steadyWeights('2026-11-23', 7, 83, -0.3 / 7, 2); // 4 weigh-ins
  const e = computeExpenditure({ completeDays: days, weights, windowDays: 7, prior: 2450 });
  assert.equal(e.confidence, 'medium');
  assert.equal(e.raw, 2560);
  assert.equal(e.tdee, 2500); // 2450 + 0.45 * 110 = 2499.5
});

test('computeExpenditure — too little data keeps the previous number', () => {
  const few = dateRange('2026-11-23', '2026-11-25').map((d) => full(d));
  const weights = steadyWeights('2026-11-23', 7, 83, 0);
  assert.equal(computeExpenditure({ completeDays: few, weights, windowDays: 7, prior: 2450 }).confidence, 'none');
  assert.equal(computeExpenditure({ completeDays: few, weights, windowDays: 7, prior: 2450 }).tdee, 2450);
  const enough = dateRange('2026-11-23', '2026-11-28').map((d) => full(d));
  const none = computeExpenditure({ completeDays: enough, weights: weights.slice(0, 2), windowDays: 7, prior: 2450 });
  assert.equal(none.confidence, 'none');
  assert.equal(none.raw, null);
  assert.equal(none.kg_per_week, null);
  const empty = computeExpenditure({ completeDays: [], weights: [], windowDays: 7, prior: 2453 });
  assert.equal(empty.tdee, 2450);
  assert.equal(empty.avg_intake, null);
});

test('computeExpenditure — a wild week cannot move the burn more than 1,000', () => {
  const days = dateRange('2026-11-09', '2026-11-29').map((d) => full(d, 2200));
  const weights = steadyWeights('2026-11-09', 21, 83, -0.5); // 3.5 kg a week: a scale problem
  const e = computeExpenditure({ completeDays: days, weights, windowDays: 21, prior: 2400 });
  assert.equal(e.raw, 3400);
  assert.equal(e.tdee, 3050);
});

// ─── Goal ────────────────────────────────────────────────────────────────────

test('goalDate — weeks to go at the pace', () => {
  assert.deepEqual(goalDate('2026-11-30', 'lose', 82, 75, 0.5), { date: '2027-03-08', remaining_kg: 7 });
  assert.deepEqual(goalDate('2026-11-30', 'gain', 60, 62, 0.25), { date: '2027-01-25', remaining_kg: 2 });
  assert.equal(goalDate('2026-11-30', 'maintain', 82, null, 0), null);
  assert.equal(goalDate('2026-11-30', 'lose', 74.9, 75, 0.5), null); // already there
  assert.equal(goalDate('2026-11-30', 'lose', null, 75, 0.5), null);
});

// ─── Check-in ────────────────────────────────────────────────────────────────

test('checkinWeekFor — the Monday to Sunday before this week', () => {
  assert.equal(checkinWeekFor('2026-11-30', '2026-11-02'), '2026-11-23'); // Monday
  assert.equal(checkinWeekFor('2026-12-06', '2026-11-02'), '2026-11-23'); // the Sunday after: same week
  assert.equal(checkinWeekFor('2026-12-07', '2026-11-02'), '2026-11-30');
});

test('checkinWeekFor — a first week needs 3 days of coaching', () => {
  assert.equal(checkinWeekFor('2026-11-30', '2026-11-27'), '2026-11-23'); // Fri, Sat, Sun
  assert.equal(checkinWeekFor('2026-11-30', '2026-11-28'), null); // Sat, Sun only
  assert.equal(checkinWeekFor('2026-11-30', '2026-11-30'), null); // started today
  assert.equal(checkinWeekFor('2026-11-26', '2026-11-26'), null);
});

function checkinFixture(over: { answers?: Map<string, Answer>; weights?: WeightPoint[]; calories?: number } = {}) {
  const days = new Map<string, DayLog>();
  for (const d of ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-29']) days.set(d, full(d, 2230));
  days.set('2026-11-27', day('2026-11-27', { breakfast: 420, lunch: 470 }));
  // Saturday: nothing logged
  return buildCheckin({
    weekStart: '2026-11-23',
    today: '2026-11-30',
    startDate: '2026-11-23',
    days,
    answers: over.answers ?? new Map(),
    weights: over.weights ?? steadyWeights('2026-11-23', 7, 83, -0.3 / 7, 2),
    usual: 2200,
    prior: 2450,
    priorSource: 'estimate',
    targets: { calories: over.calories ?? 1950, protein: 150 },
    profile: { goal_type: 'lose', goal_weight_kg: 75, pace_kg_week: 0.5, sex: 'male' },
  });
}

test('buildCheckin — leaves out the short and the empty day', () => {
  const c = checkinFixture();
  assert.equal(c.week_end, '2026-11-29');
  assert.equal(c.days.length, 7);
  assert.equal(c.complete_days, 5);
  assert.equal(c.days[4].status, 'short');
  assert.deepEqual(c.days[4].missing, ['dinner']);
  assert.equal(c.days[5].status, 'empty');
  assert.deepEqual(c.days[5].missing, ['breakfast', 'lunch', 'dinner']);
  assert.equal(c.expenditure.confidence, 'medium');
  assert.equal(c.expenditure.avg_intake, 2230);
  assert.equal(c.expenditure.tdee, 2500);
  assert.equal(c.tdee_source, 'calculated');
  assert.deepEqual(c.proposed, { calories: 1950, protein: 150 }); // 2500 - 550 = 1950
  assert.equal(c.changed, false);
  assert.equal(c.goal.date !== null, true);
});

test('buildCheckin — "That was everything" pulls the day into the maths', () => {
  const c = checkinFixture({ answers: new Map([['2026-11-27', 'complete']]) });
  assert.equal(c.complete_days, 6);
  assert.equal(c.days[4].status, 'complete');
  assert.equal(c.expenditure.avg_intake, Math.round((2230 * 5 + 890) / 6));
});

test('buildCheckin — proposes a change when the target is off', () => {
  const c = checkinFixture({ calories: 1500 });
  assert.equal(c.proposed.calories, 1950);
  assert.equal(c.changed, true);
});

test('buildCheckin — without weigh-ins nothing changes', () => {
  const c = checkinFixture({ weights: [], calories: 1500 });
  assert.equal(c.expenditure.confidence, 'none');
  assert.equal(c.tdee_source, 'estimate');
  assert.equal(c.proposed.calories, 1500);
  assert.equal(c.changed, false);
  assert.equal(c.trend_kg, null);
  assert.equal(c.goal.date, null);
});

test('buildCheckin — a week with no weigh-in does not reuse older ones', () => {
  const c = checkinFixture({ weights: steadyWeights('2026-11-09', 7, 83, -0.1, 2) });
  assert.equal(c.weigh_ins_week, 0);
  assert.equal(c.expenditure.confidence, 'none');
  assert.equal(c.expenditure.tdee, 2450);
  assert.ok(summaryText(c)[1].includes('a weigh-in during the week'));
});

test('buildCheckin — a first week that began mid-week only covers its own days', () => {
  const days = new Map<string, DayLog>();
  for (const d of ['2026-11-27', '2026-11-28', '2026-11-29']) days.set(d, full(d));
  const c = buildCheckin({
    weekStart: '2026-11-23',
    today: '2026-11-30',
    startDate: '2026-11-27',
    days,
    answers: new Map(),
    weights: [{ date: '2026-11-27', weight_kg: 83 }],
    usual: 2200,
    prior: 2450,
    priorSource: 'estimate',
    targets: { calories: 1950, protein: 150 },
    profile: { goal_type: 'maintain', goal_weight_kg: null, pace_kg_week: 0, sex: 'female' },
  });
  assert.deepEqual(c.days.map((d) => d.date), ['2026-11-27', '2026-11-28', '2026-11-29']);
  assert.equal(c.window.days, 3);
  assert.equal(c.expenditure.confidence, 'none');
  assert.equal(c.meal_avg?.dinner.kcal, 880);
});

test('buildCheckin — a week with nothing logged at all', () => {
  const c = buildCheckin({
    weekStart: '2026-11-23',
    today: '2026-11-30',
    startDate: '2026-11-01',
    days: new Map(),
    answers: new Map(),
    weights: [],
    usual: 2000,
    prior: 2450,
    priorSource: 'calculated',
    targets: { calories: 1950, protein: 150 },
    profile: { goal_type: 'lose', goal_weight_kg: 75, pace_kg_week: 0.5, sex: 'male' },
  });
  assert.equal(c.complete_days, 0);
  assert.equal(c.protein_avg, null);
  assert.equal(c.meal_avg, null);
  assert.equal(c.tdee_source, 'calculated');
  assert.equal(c.changed, false);
  assert.ok(summaryText(c)[0].startsWith('0 of 7 days'));
});

test('summaryText — says what happened and why', () => {
  const lines = summaryText(checkinFixture());
  assert.equal(lines[0], '5 of 7 days were logged in full. Friday and Saturday were left out.');
  assert.ok(lines[1].includes('averaged 2,230 kcal'));
  assert.ok(lines[1].includes('fell about 0.3 kg a week'));
  assert.ok(lines[1].includes('2,560 kcal'));
  assert.ok(lines[2].includes('I had 2,450'));
  assert.ok(lines[2].includes('2,500 kcal'));
});

test('summaryText — says what is missing when there is too little data', () => {
  const lines = summaryText(checkinFixture({ weights: [] }));
  assert.equal(lines.length, 2);
  assert.ok(lines[1].includes('a weigh-in during the week'));
  assert.ok(lines[1].includes('1,950 kcal'));
});
