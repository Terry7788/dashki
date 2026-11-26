// server/src/coach.ts
//
// Pure maths for the AI Smart Coach (MacroFactor-style). No DB access and no
// AI: the route handler loads the inputs, and Claude only writes the weekly
// observations on top of the numbers worked out here.

import { addDays, daysBetween } from './journey';

export const KCAL_PER_KG = 7700;
export const TREND_ALPHA = 0.15; // daily smoothing of the trend weight's level
export const TREND_BETA = 0.1; // ...and of its direction
export const WINDOW_DAYS = 21; // how far back the burn calculation looks
export const USUAL_LOOKBACK_DAYS = 28;
export const USUAL_MIN_DAYS = 5;
export const MIN_CHECKIN_DAYS = 3; // a first week shorter than this waits for the next Monday

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export const MAIN_MEALS: MealType[] = ['breakfast', 'lunch', 'dinner'];
export const MEAL_ORDER: MealType[] = ['breakfast', 'lunch', 'snack', 'dinner'];

export type GoalType = 'lose' | 'maintain' | 'gain';
export type Sex = 'male' | 'female';
export type Activity = 'low' | 'mid' | 'high';
export type Answer = 'complete' | 'skip';
export type Confidence = 'none' | 'low' | 'medium' | 'high';

/** complete: counts in the maths and the streak. short / empty: looks partly
 *  logged (or not logged) and nobody has answered yet. skipped: the user said
 *  "Don't remember". today: still in progress. off: before coaching started
 *  or in the future. */
export type DayStatus = 'complete' | 'short' | 'empty' | 'skipped' | 'today' | 'off';

export interface MealTotals {
  kcal: number;
  protein: number;
  count: number;
}

export interface DayLog {
  date: string;
  kcal: number;
  protein: number;
  meals: Record<MealType, MealTotals>;
}

export interface WeightPoint {
  date: string;
  weight_kg: number;
}

export function emptyMeals(): Record<MealType, MealTotals> {
  return {
    breakfast: { kcal: 0, protein: 0, count: 0 },
    lunch: { kcal: 0, protein: 0, count: 0 },
    snack: { kcal: 0, protein: 0, count: 0 },
    dinner: { kcal: 0, protein: 0, count: 0 },
  };
}

// ─── Dates ───────────────────────────────────────────────────────────────────

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(iso: string): number {
  return (new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7;
}

export function mondayOf(iso: string): string {
  return addDays(iso, -weekdayIndex(iso));
}

export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

// ─── Starting estimate ───────────────────────────────────────────────────────

const ACTIVITY_FACTOR: Record<Activity, number> = { low: 1.4, mid: 1.5, high: 1.7 };

/** Mifflin-St Jeor resting burn times an everyday-activity factor. Only used
 *  until the user's own data can replace it. */
export function estimateTdee(p: {
  sex: Sex;
  age: number;
  height_cm: number;
  weight_kg: number;
  activity: Activity;
}): number {
  const bmr = 10 * p.weight_kg + 6.25 * p.height_cm - 5 * p.age + (p.sex === 'male' ? 5 : -161);
  return Math.round((bmr * ACTIVITY_FACTOR[p.activity]) / 10) * 10;
}

export function calorieFloor(sex: Sex | null): number {
  return sex === 'male' ? 1500 : 1200;
}

/** Daily calories for a burn, a goal and a pace (kg a week), to the nearest 50.
 *  Never below the floor for losing weight. */
export function targetCalories(
  tdee: number,
  goal: GoalType,
  paceKgWeek: number,
  sex: Sex | null,
): { calories: number; floored: boolean } {
  const daily = (Math.abs(paceKgWeek) * KCAL_PER_KG) / 7;
  const raw = goal === 'lose' ? tdee - daily : goal === 'gain' ? tdee + daily : tdee;
  const rounded = Math.round(raw / 50) * 50;
  const floor = calorieFloor(sex);
  if (rounded < floor) return { calories: floor, floored: true };
  return { calories: rounded, floored: false };
}

/** Protein stays where the user has it unless it is well outside a sensible
 *  range for their weight; then 2.0 g per kg of the reference weight (the goal
 *  weight when losing, the current weight otherwise), to the nearest 5 g. */
export function proteinSuggestion(
  current: number,
  goal: GoalType,
  goalWeightKg: number | null,
  weightKg: number | null,
): number {
  const ref = goal === 'lose' && goalWeightKg ? goalWeightKg : weightKg ?? goalWeightKg;
  if (!ref || !Number.isFinite(current) || current <= 0) return current;
  const perKg = current / ref;
  if (perKg >= 1.4 && perKg <= 2.6) return current;
  const suggested = Math.round((ref * 2.0) / 5) * 5;
  return Math.min(220, Math.max(80, suggested));
}

// ─── Which days count ────────────────────────────────────────────────────────

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** What a full day of eating usually comes to: the median of recent days that
 *  are not obviously partial, or that the person confirmed were everything
 *  (so someone who really eats far under their target stops being asked).
 *  Falls back to the calorie target until there are enough of them. */
export function usualIntake(
  days: DayLog[],
  targetCalories: number,
  today: string,
  confirmed?: Set<string>,
): number {
  const from = addDays(today, -USUAL_LOOKBACK_DAYS);
  const totals = days
    .filter(
      (d) =>
        d.date >= from &&
        d.date < today &&
        d.kcal > 0 &&
        (d.kcal >= 0.6 * targetCalories || confirmed?.has(d.date)),
    )
    .map((d) => d.kcal);
  if (totals.length < USUAL_MIN_DAYS) return targetCalories;
  return Math.round(median(totals));
}

export function missingMainMeals(day: DayLog | undefined): MealType[] {
  return MAIN_MEALS.filter((m) => !day || day.meals[m].count === 0);
}

/** A day looks short when it is far under the usual, or when dinner (or two
 *  main meals) is missing and the total is still clearly under the usual. */
export function looksShort(day: DayLog, usual: number): boolean {
  if (day.kcal < 0.6 * usual) return true;
  const missing = missingMainMeals(day);
  const mealGap = missing.includes('dinner') || missing.length >= 2;
  return mealGap && day.kcal < 0.8 * usual;
}

export function classifyDay(
  date: string,
  day: DayLog | undefined,
  answer: Answer | undefined,
  ctx: { today: string; startDate: string; usual: number },
): DayStatus {
  if (date < ctx.startDate || date > ctx.today) return 'off';
  if (date === ctx.today) return 'today';
  if (!day || day.kcal <= 0) return answer === 'skip' ? 'skipped' : 'empty';
  if (answer === 'complete') return 'complete';
  if (!looksShort(day, ctx.usual)) return 'complete';
  return answer === 'skip' ? 'skipped' : 'short';
}

/** Fully logged days in a row, counting back from yesterday. Today joins in
 *  once it no longer looks short. */
export function completeStreak(
  statusOf: (date: string) => DayStatus,
  today: string,
  startDate: string,
  todayLooksComplete: boolean,
): { days: number; today: boolean } {
  let days = 0;
  for (let d = addDays(today, -1); d >= startDate; d = addDays(d, -1)) {
    if (statusOf(d) !== 'complete') break;
    days++;
  }
  if (todayLooksComplete) days++;
  return { days, today: todayLooksComplete };
}

// ─── Weight ──────────────────────────────────────────────────────────────────

/** Smoothed trend weight, one point per weigh-in. It follows both the level
 *  and the direction of travel (Holt's method), so during a steady loss the
 *  trend runs through the scale readings instead of trailing behind them. A
 *  gap of n days counts as n daily steps. */
export function trendSeries(weights: WeightPoint[]): Array<WeightPoint & { trend_kg: number }> {
  const sorted = [...weights].sort((a, b) => a.date.localeCompare(b.date));
  const out: Array<WeightPoint & { trend_kg: number }> = [];
  let level: number | null = null;
  let perDay = 0;
  let prev: string | null = null;
  for (const w of sorted) {
    if (level === null || prev === null) {
      level = w.weight_kg;
    } else {
      const gap = Math.max(1, daysBetween(prev, w.date));
      const alpha = 1 - Math.pow(1 - TREND_ALPHA, gap);
      const beta = 1 - Math.pow(1 - TREND_BETA, gap);
      const predicted: number = level + perDay * gap;
      const next: number = predicted + alpha * (w.weight_kg - predicted);
      perDay = perDay + beta * ((next - level) / gap - perDay);
      level = next;
    }
    prev = w.date;
    out.push({ ...w, trend_kg: Math.round(level * 100) / 100 });
  }
  return out;
}

/** Least-squares rate of change in kg a day, or null when the weigh-ins are
 *  too few or too close together to say. */
export function weightSlope(weights: WeightPoint[]): number | null {
  if (weights.length < 3) return null;
  const sorted = [...weights].sort((a, b) => a.date.localeCompare(b.date));
  const span = daysBetween(sorted[0].date, sorted[sorted.length - 1].date);
  if (span < 5) return null;
  const xs = sorted.map((w) => daysBetween(sorted[0].date, w.date));
  const ys = sorted.map((w) => w.weight_kg);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) * (xs[i] - mx);
  }
  if (den === 0) return null;
  return num / den;
}

// ─── Burn ────────────────────────────────────────────────────────────────────

export interface Expenditure {
  tdee: number; // what the coach now believes, to the nearest 10
  raw: number | null; // what this window alone says
  confidence: Confidence;
  complete_days: number;
  weigh_ins: number;
  avg_intake: number | null;
  kg_per_week: number | null;
}

const BLEND: Record<Confidence, number> = { none: 0, low: 0.25, medium: 0.45, high: 0.65 };

/** Burn = what you ate on fully logged days, minus the energy your weight
 *  change accounts for. The result is blended with the previous belief by how
 *  much data there is, so one odd week cannot swing the target. */
export function computeExpenditure(input: {
  completeDays: DayLog[];
  weights: WeightPoint[];
  windowDays: number;
  prior: number;
}): Expenditure {
  const { completeDays, weights, windowDays, prior } = input;
  const slope = weightSlope(weights);
  const complete = completeDays.length;
  const avg = complete > 0 ? completeDays.reduce((a, d) => a + d.kcal, 0) / complete : null;

  let confidence: Confidence;
  if (complete < 4 || slope === null || avg === null) confidence = 'none';
  else if (complete < 5 || weights.length < 4) confidence = 'low';
  else if (complete >= 10 && weights.length >= 8 && windowDays >= 14) confidence = 'high';
  else confidence = 'medium';

  const base = {
    complete_days: complete,
    weigh_ins: weights.length,
    avg_intake: avg === null ? null : Math.round(avg),
    kg_per_week: slope === null ? null : Math.round(slope * 7 * 100) / 100,
  };
  if (confidence === 'none' || slope === null || avg === null) {
    return { tdee: Math.round(prior / 10) * 10, raw: null, confidence: 'none', ...base };
  }

  const unclamped = avg - slope * KCAL_PER_KG;
  const raw = Math.min(prior + 1000, Math.max(prior - 1000, Math.min(6000, Math.max(1000, unclamped))));
  const tdee = prior + BLEND[confidence] * (raw - prior);
  return { tdee: Math.round(tdee / 10) * 10, raw: Math.round(raw), confidence, ...base };
}

// ─── Goal ────────────────────────────────────────────────────────────────────

/** When the goal weight is reached at the chosen pace, or null when there is
 *  no goal to move towards (maintaining, already there, or facing away). */
export function goalDate(
  today: string,
  goal: GoalType,
  currentKg: number | null,
  goalKg: number | null,
  paceKgWeek: number,
): { date: string; remaining_kg: number } | null {
  if (goal === 'maintain' || currentKg === null || goalKg === null || paceKgWeek <= 0) return null;
  const remaining = goal === 'lose' ? currentKg - goalKg : goalKg - currentKg;
  if (remaining <= 0) return null;
  const days = Math.ceil((remaining / paceKgWeek) * 7);
  return { date: addDays(today, days), remaining_kg: Math.round(remaining * 10) / 10 };
}

// ─── Weekly check-in ─────────────────────────────────────────────────────────

export interface CheckinDay {
  date: string;
  status: DayStatus;
  kcal: number;
  protein: number;
  missing: MealType[];
}

export interface CheckinData {
  week_start: string;
  week_end: string;
  days: CheckinDay[]; // only the days coaching covered
  complete_days: number;
  weigh_ins_week: number;
  window: { from: string; to: string; days: number };
  expenditure: Expenditure;
  tdee_prev: number;
  tdee_source: 'estimate' | 'calculated';
  trend_kg: number | null;
  protein_avg: number | null; // fully logged days of this week
  meal_avg: Record<MealType, { kcal: number; protein: number }> | null;
  target_prev: { calories: number; protein: number };
  proposed: { calories: number; protein: number };
  floored: boolean;
  changed: boolean;
  goal: {
    type: GoalType;
    weight_kg: number | null;
    pace_kg_week: number;
    date: string | null;
    remaining_kg: number | null;
  };
}

export interface CheckinInput {
  weekStart: string; // a Monday
  today: string;
  startDate: string;
  days: Map<string, DayLog>;
  answers: Map<string, Answer>;
  weights: WeightPoint[]; // every weigh-in since coaching started
  usual: number;
  prior: number;
  priorSource: 'estimate' | 'calculated';
  targets: { calories: number; protein: number };
  profile: { goal_type: GoalType; goal_weight_kg: number | null; pace_kg_week: number; sex: Sex | null };
}

/** The week a check-in on `today` reviews (the Monday to Sunday before the
 *  current week), or null when coaching covered too little of it. */
export function checkinWeekFor(today: string, startDate: string): string | null {
  const weekStart = addDays(mondayOf(today), -7);
  const weekEnd = addDays(weekStart, 6);
  const from = startDate > weekStart ? startDate : weekStart;
  if (from > weekEnd) return null;
  if (daysBetween(from, weekEnd) + 1 < MIN_CHECKIN_DAYS) return null;
  return weekStart;
}

export function buildCheckin(input: CheckinInput): CheckinData {
  const { weekStart, today, startDate, days, answers, usual, prior, targets, profile } = input;
  const weekEnd = addDays(weekStart, 6);
  const from = startDate > weekStart ? startDate : weekStart;
  const ctx = { today, startDate, usual };
  const statusOf = (d: string) => classifyDay(d, days.get(d), answers.get(d), ctx);

  const weekDays: CheckinDay[] = dateRange(from, weekEnd).map((date) => {
    const log = days.get(date);
    const status = statusOf(date);
    return {
      date,
      status,
      kcal: Math.round(log?.kcal ?? 0),
      protein: Math.round(log?.protein ?? 0),
      missing: status === 'complete' ? [] : missingMainMeals(log),
    };
  });
  const completeWeek = weekDays.filter((d) => d.status === 'complete');

  const earliest = addDays(weekEnd, -(WINDOW_DAYS - 1));
  const windowFrom = startDate > earliest ? startDate : earliest;
  const windowDates = dateRange(windowFrom, weekEnd);
  const windowComplete = windowDates
    .filter((d) => statusOf(d) === 'complete')
    .map((d) => days.get(d) as DayLog);
  const weighInsWeek = input.weights.filter((w) => w.date >= from && w.date <= weekEnd).length;
  // A week with no weigh-in adds nothing new: re-reading older weigh-ins would
  // count the same evidence twice.
  const windowWeights =
    weighInsWeek === 0 ? [] : input.weights.filter((w) => w.date >= windowFrom && w.date <= weekEnd);

  const expenditure = computeExpenditure({
    completeDays: windowComplete,
    weights: windowWeights,
    windowDays: windowDates.length,
    prior,
  });
  const calculated = expenditure.confidence !== 'none';

  const trend = trendSeries(input.weights.filter((w) => w.date <= weekEnd));
  const trendKg = trend.length ? trend[trend.length - 1].trend_kg : null;

  let proposedCalories = targets.calories;
  let floored = false;
  if (calculated) {
    const t = targetCalories(expenditure.tdee, profile.goal_type, profile.pace_kg_week, profile.sex);
    proposedCalories = t.calories;
    floored = t.floored;
  }
  const proposedProtein = proteinSuggestion(
    targets.protein,
    profile.goal_type,
    profile.goal_weight_kg,
    trendKg,
  );

  let mealAvg: CheckinData['meal_avg'] = null;
  let proteinAvg: number | null = null;
  if (completeWeek.length > 0) {
    const n = completeWeek.length;
    proteinAvg = Math.round(completeWeek.reduce((a, d) => a + d.protein, 0) / n);
    mealAvg = emptyMeals() as unknown as NonNullable<CheckinData['meal_avg']>;
    for (const m of MEAL_ORDER) {
      let kcal = 0;
      let protein = 0;
      for (const d of completeWeek) {
        const log = days.get(d.date) as DayLog;
        kcal += log.meals[m].kcal;
        protein += log.meals[m].protein;
      }
      mealAvg[m] = { kcal: Math.round(kcal / n), protein: Math.round(protein / n) };
    }
  }

  const gd = goalDate(today, profile.goal_type, trendKg, profile.goal_weight_kg, profile.pace_kg_week);

  return {
    week_start: weekStart,
    week_end: weekEnd,
    days: weekDays,
    complete_days: completeWeek.length,
    weigh_ins_week: weighInsWeek,
    window: { from: windowFrom, to: weekEnd, days: windowDates.length },
    expenditure,
    tdee_prev: Math.round(prior / 10) * 10,
    tdee_source: calculated ? 'calculated' : input.priorSource,
    trend_kg: trendKg,
    protein_avg: proteinAvg,
    meal_avg: mealAvg,
    target_prev: { calories: targets.calories, protein: targets.protein },
    proposed: { calories: proposedCalories, protein: proposedProtein },
    floored,
    changed: proposedCalories !== targets.calories || proposedProtein !== targets.protein,
    goal: {
      type: profile.goal_type,
      weight_kg: profile.goal_weight_kg,
      pace_kg_week: profile.pace_kg_week,
      date: gd?.date ?? null,
      remaining_kg: gd?.remaining_kg ?? null,
    },
  };
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function weekdayName(iso: string): string {
  return WEEKDAYS[weekdayIndex(iso)];
}

function listWords(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

/** The plain-words summary of the numbers. Written by code, not by Claude, so
 *  it can never disagree with them. */
export function summaryText(c: CheckinData): string[] {
  const out: string[] = [];
  const total = c.days.length;
  const left = c.days.filter((d) => d.status !== 'complete');
  let first = `${c.complete_days} of ${total} days were logged in full.`;
  if (left.length > 0 && left.length <= 4) {
    first += ` ${listWords(left.map((d) => weekdayName(d.date)))} ${left.length === 1 ? 'was' : 'were'} left out.`;
  }
  out.push(first);

  const e = c.expenditure;
  if (e.confidence === 'none') {
    const need: string[] = [];
    if (e.complete_days < 4) need.push('at least 4 fully logged days');
    if (c.weigh_ins_week === 0) need.push('a weigh-in during the week (there were none)');
    else if (e.kg_per_week === null) need.push('at least 3 weigh-ins spread over 5 days or more');
    out.push(
      `That is not enough to update my estimate of your burn, so it stays at ${fmt(e.tdee)} kcal a day. ` +
        `I need ${listWords(need)}. ` +
        `Your target stays at ${fmt(c.target_prev.calories)} kcal.`,
    );
    return out;
  }

  const rate = e.kg_per_week as number;
  const move =
    Math.abs(rate) < 0.05
      ? 'your weight held steady'
      : `your weight ${rate < 0 ? 'fell' : 'rose'} about ${Math.abs(rate).toFixed(1)} kg a week`;
  out.push(
    `Over the last ${c.window.days} days you averaged ${fmt(e.avg_intake as number)} kcal on full days and ${move}. ` +
      `On its own that points to a burn of ${fmt(e.raw as number)} kcal a day.`,
  );
  out.push(
    e.tdee === c.tdee_prev
      ? `That matches what I had, so my estimate of your burn stays at ${fmt(e.tdee)} kcal a day.`
      : `I had ${fmt(c.tdee_prev)}, so my estimate of your burn moves to ${fmt(e.tdee)} kcal a day.`,
  );
  if (c.floored) {
    out.push(`${fmt(c.proposed.calories)} kcal is the lowest I will suggest.`);
  }
  return out;
}
