// AI Smart Coach routes.
//
// GET  /api/coach/state                  everything Home, the Coach page and Weight need
// POST /api/coach/offer/dismiss          "No thanks" on the one-time offer
// POST /api/coach/preview                starting numbers for a profile (setup, edit goal)
// POST /api/coach/enable                 turn coaching on (starts fresh from today)
// PUT  /api/coach/settings               change goal, pace or the about-you details
// POST /api/coach/disable                turn coaching off, restore the old goals
// GET  /api/coach/day/:date              what was logged on a day that looks short
// POST /api/coach/day/:date              answer it: complete | skip | null (clear)
// GET  /api/coach/checkins/:id           one weekly check-in in full
// POST /api/coach/checkins/:id/decision  accept | keep
//
// The maths is in ../coach.ts. Claude only writes the observations (../coach-note.ts).

import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { dbAll, dbGet, dbRun } from '../auth';
import { getIo } from '../socket';
import { syncWeightGoal, todayLocalIso } from '../dashko-sync';
import { addDays, daysBetween } from '../journey';
import { logger } from '../logger';
import { claude } from '../claude';
import { writeObservations, type WeekFood } from '../coach-note';
import {
  MEAL_ORDER,
  buildCheckin,
  checkinWeekFor,
  classifyDay,
  completeStreak,
  dateRange,
  emptyMeals,
  estimateTdee,
  goalDate,
  isIsoDate,
  looksShort,
  missingMainMeals,
  mondayOf,
  proteinSuggestion,
  summaryText,
  targetCalories,
  trendSeries,
  usualIntake,
  type Activity,
  type Answer,
  type CheckinData,
  type DayLog,
  type DayStatus,
  type GoalType,
  type MealType,
  type Sex,
  type WeightPoint,
} from '../coach';

const router = Router();

const DEFAULT_CALORIES = 2000;
const DEFAULT_PROTEIN = 150;
const NOTE_RETRY_MS = 10 * 60 * 1000;

// ─── Rows ────────────────────────────────────────────────────────────────────

interface CoachRow {
  id: number;
  enabled: number;
  offer_seen_at: string | null;
  start_date: string | null;
  goal_type: GoalType | null;
  goal_weight_kg: number | null;
  pace_kg_week: number | null;
  sex: Sex | null;
  age: number | null;
  height_cm: number | null;
  activity: Activity | null;
  start_weight_kg: number | null;
  estimate_tdee: number | null;
  prev_calories: number | null;
  prev_protein: number | null;
}

interface CheckinRow {
  id: number;
  week_start: string;
  week_end: string;
  data: string;
  data_hash: string;
  note: string | null;
  note_state: 'pending' | 'ready' | 'failed' | 'off';
  decision: 'accepted' | 'kept' | 'expired' | null;
  decided_at: string | null;
  created_at: string;
}

interface Targets {
  calories: number;
  protein: number;
  weight_kg: number | null;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** One change at a time: two page loads at once must not both create Monday's check-in. */
let chain: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

function emitCoach(): void {
  try {
    getIo().emit('coach-updated', {});
  } catch (_) {
    /* sockets are best-effort */
  }
}

/** COACH_TEST_TODAY=YYYY-MM-DD pins the date, for walking a test copy through
 *  several weeks. Never set it on a real instance. */
function serverToday(): string {
  const pinned = process.env.COACH_TEST_TODAY;
  return isIsoDate(pinned) ? pinned : todayLocalIso();
}

/** The page says which day it is (the phone may be travelling); the server's
 *  own date wins if the two are more than a day apart. */
function resolveToday(req: Request): string {
  const server = serverToday();
  const asked = (req.query.today ?? req.body?.today) as unknown;
  if (isIsoDate(asked) && Math.abs(daysBetween(server, asked)) <= 1) return asked;
  return server;
}

async function loadRow(): Promise<CoachRow> {
  await dbRun(`INSERT OR IGNORE INTO CoachState (id) VALUES (1)`);
  return (await dbGet<CoachRow>(`SELECT * FROM CoachState WHERE id = 1`)) as CoachRow;
}

async function loadTargets(): Promise<Targets> {
  const row = await dbGet<{ calories: number | null; protein: number | null; weight_kg: number | null }>(
    `SELECT calories, protein, weight_kg FROM Goals WHERE id = 1`,
  );
  return {
    calories: row?.calories ?? DEFAULT_CALORIES,
    protein: row?.protein ?? DEFAULT_PROTEIN,
    weight_kg: row?.weight_kg ?? null,
  };
}

async function emitGoals(): Promise<void> {
  const row = await dbGet<Record<string, unknown>>(
    `SELECT id, calories, protein, carbs, fat, fiber, steps, weight_kg,
            weight_journey_start_date, tdee_calories, updated_at
     FROM Goals WHERE id = 1`,
  );
  if (!row) return;
  const goals = {
    ...row,
    calories: row.calories ?? DEFAULT_CALORIES,
    protein: row.protein ?? DEFAULT_PROTEIN,
    steps: row.steps ?? 10000,
  };
  try {
    getIo().emit('goals-updated', goals);
  } catch (_) {
    /* best-effort */
  }
}

async function setGoals(fields: Record<string, number | null>): Promise<void> {
  const keys = Object.keys(fields);
  if (keys.length === 0) return;
  await dbRun(`INSERT OR IGNORE INTO Goals (id) VALUES (1)`);
  await dbRun(
    `UPDATE Goals SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = 1`,
    keys.map((k) => fields[k]),
  );
  await emitGoals();
}

function asMeal(value: string): MealType {
  return (MEAL_ORDER as string[]).includes(value) ? (value as MealType) : 'snack';
}

async function loadDays(from: string, to: string): Promise<Map<string, DayLog>> {
  const rows = await dbAll<{ date: string; meal_type: string; kcal: number; protein: number; n: number }>(
    `SELECT date, meal_type, SUM(calories_snapshot) AS kcal,
            SUM(COALESCE(protein_snapshot, 0)) AS protein, COUNT(*) AS n
     FROM JournalEntries WHERE date BETWEEN ? AND ? GROUP BY date, meal_type`,
    [from, to],
  );
  const days = new Map<string, DayLog>();
  for (const r of rows) {
    let day = days.get(r.date);
    if (!day) {
      day = { date: r.date, kcal: 0, protein: 0, meals: emptyMeals() };
      days.set(r.date, day);
    }
    const meal = day.meals[asMeal(r.meal_type)];
    meal.kcal += r.kcal ?? 0;
    meal.protein += r.protein ?? 0;
    meal.count += r.n ?? 0;
    day.kcal += r.kcal ?? 0;
    day.protein += r.protein ?? 0;
  }
  return days;
}

interface Ctx {
  today: string;
  row: CoachRow;
  targets: Targets;
  days: Map<string, DayLog>;
  answers: Map<string, Answer>;
  weights: WeightPoint[];
  usual: number;
  statusOf: (date: string) => DayStatus;
}

async function loadCtx(today: string): Promise<Ctx> {
  const row = await loadRow();
  const targets = await loadTargets();
  const start = row.enabled && row.start_date ? row.start_date : null;
  const days = start ? await loadDays(start, today) : new Map<string, DayLog>();
  const answers = new Map<string, Answer>();
  let weights: WeightPoint[] = [];
  if (start) {
    const a = await dbAll<{ date: string; answer: string }>(
      `SELECT date, answer FROM CoachDays WHERE date BETWEEN ? AND ?`,
      [start, today],
    );
    for (const r of a) if (r.answer === 'complete' || r.answer === 'skip') answers.set(r.date, r.answer);
    weights = await dbAll<WeightPoint>(
      `SELECT date, weight_kg FROM WeightEntries WHERE date BETWEEN ? AND ? ORDER BY date ASC`,
      [start, today],
    );
  }
  const confirmed = new Set([...answers].filter(([, a]) => a === 'complete').map(([d]) => d));
  const usual = usualIntake([...days.values()], targets.calories, today, confirmed);
  const statusOf = (date: string): DayStatus =>
    start ? classifyDay(date, days.get(date), answers.get(date), { today, startDate: start, usual }) : 'off';
  return { today, row, targets, days, answers, weights, usual, statusOf };
}

function relevantCheckins(startDate: string): Promise<CheckinRow[]> {
  return dbAll<CheckinRow>(
    `SELECT * FROM CoachCheckins WHERE week_end >= ? ORDER BY week_start DESC`,
    [startDate],
  );
}

function parseData(row: CheckinRow): CheckinData {
  return JSON.parse(row.data) as CheckinData;
}

/** What the coach currently believes the burn is: the newest check-in, or the
 *  starting estimate until there is one. */
function currentTdee(row: CoachRow, checkins: CheckinRow[]): { value: number; source: 'estimate' | 'calculated'; confidence: string } {
  if (checkins.length > 0) {
    const d = parseData(checkins[0]);
    return { value: d.expenditure.tdee, source: d.tdee_source, confidence: d.expenditure.confidence };
  }
  return { value: Math.round((row.estimate_tdee ?? DEFAULT_CALORIES) / 10) * 10, source: 'estimate', confidence: 'none' };
}

// ─── Weekly check-in: create, refresh, write the note ────────────────────────

const noteInFlight = new Set<string>();
const noteLastFail = new Map<string, number>();

async function loadWeekFoods(from: string, to: string): Promise<WeekFood[]> {
  const rows = await dbAll<{ date: string; meal_type: string; name: string; kcal: number; protein: number | null }>(
    `SELECT date, meal_type, food_name_snapshot AS name, calories_snapshot AS kcal, protein_snapshot AS protein
     FROM JournalEntries WHERE date BETWEEN ? AND ? ORDER BY date ASC, logged_at ASC`,
    [from, to],
  );
  return rows.map((r) => ({
    date: r.date,
    meal: asMeal(r.meal_type),
    name: String(r.name).slice(0, 80),
    kcal: r.kcal ?? 0,
    protein: r.protein ?? 0,
  }));
}

function startNote(id: number, hash: string, ctx: Ctx, data: CheckinData, foods: WeekFood[]): void {
  const key = `${id}:${hash}`;
  if (noteInFlight.has(key)) return;
  noteInFlight.add(key);
  const start = ctx.row.start_date as string;
  const gaps = dateRange(start, data.week_end)
    .filter((d) => ctx.statusOf(d) !== 'complete')
    .map((d) => ({ date: d, missing: missingMainMeals(ctx.days.get(d)) }));

  writeObservations({ checkin: data, foods, gaps })
    .then(async (observations) => {
      await dbRun(
        `UPDATE CoachCheckins SET note = ?, note_state = 'ready' WHERE id = ? AND data_hash = ?`,
        [JSON.stringify(observations), id, hash],
      );
      emitCoach();
    })
    .catch(async (err: Error) => {
      logger.warn(`[coach] weekly note failed: ${err.message}`);
      noteLastFail.set(key, Date.now());
      await dbRun(
        `UPDATE CoachCheckins SET note_state = 'failed' WHERE id = ? AND data_hash = ? AND note_state = 'pending'`,
        [id, hash],
      ).catch(() => undefined);
      emitCoach();
    })
    .finally(() => noteInFlight.delete(key));
}

/** Makes sure last week's check-in exists and, while nobody has decided on
 *  it, that its numbers follow the data (a late answer about Sunday counts). */
async function ensureCheckin(ctx: Ctx): Promise<void> {
  const { row, today } = ctx;
  if (!row.enabled || !row.start_date || !row.goal_type) return;
  const weekStart = checkinWeekFor(today, row.start_date);
  if (!weekStart) return;

  const all = await relevantCheckins(row.start_date);
  const existing = all.find((c) => c.week_start === weekStart);
  if (existing?.decision) return;

  const prev = all.find((c) => c.week_start < weekStart);
  const prevData = prev ? parseData(prev) : null;
  const data = buildCheckin({
    weekStart,
    today,
    startDate: row.start_date,
    days: ctx.days,
    answers: ctx.answers,
    weights: ctx.weights,
    usual: ctx.usual,
    prior: prevData ? prevData.expenditure.tdee : row.estimate_tdee ?? DEFAULT_CALORIES,
    priorSource: prevData ? prevData.tdee_source : 'estimate',
    targets: { calories: ctx.targets.calories, protein: ctx.targets.protein },
    profile: {
      goal_type: row.goal_type,
      goal_weight_kg: row.goal_weight_kg,
      pace_kg_week: row.pace_kg_week ?? 0,
      sex: row.sex,
    },
  });

  // The note only depends on what was eaten, not on the burn or the goal date.
  const foods = await loadWeekFoods(data.days[0].date, data.week_end);
  const hash = crypto
    .createHash('sha1')
    .update(JSON.stringify([data.days, data.target_prev.protein, foods]))
    .digest('hex');
  const json = JSON.stringify(data);
  const noteOff = !claude;

  let id: number;
  let state: CheckinRow['note_state'];
  if (!existing) {
    await dbRun(
      `UPDATE CoachCheckins SET decision = 'expired', decided_at = CURRENT_TIMESTAMP
       WHERE decision IS NULL AND week_start < ?`,
      [weekStart],
    );
    state = noteOff ? 'off' : 'pending';
    const ins = await dbRun(
      `INSERT INTO CoachCheckins (week_start, week_end, data, data_hash, note_state) VALUES (?, ?, ?, ?, ?)`,
      [weekStart, data.week_end, json, hash, state],
    );
    id = ins.lastID;
    emitCoach();
  } else {
    id = existing.id;
    state = existing.note_state;
    if (existing.data_hash !== hash) {
      state = noteOff ? 'off' : 'pending';
      await dbRun(
        `UPDATE CoachCheckins SET data = ?, data_hash = ?, note = NULL, note_state = ? WHERE id = ?`,
        [json, hash, state, id],
      );
      emitCoach();
    } else if (existing.data !== json) {
      await dbRun(`UPDATE CoachCheckins SET data = ? WHERE id = ?`, [json, id]);
    }
    if (state === 'failed' && !noteOff) {
      const last = noteLastFail.get(`${id}:${hash}`) ?? 0;
      if (Date.now() - last > NOTE_RETRY_MS) {
        state = 'pending';
        await dbRun(`UPDATE CoachCheckins SET note_state = 'pending' WHERE id = ?`, [id]);
      }
    }
  }
  if (state === 'pending') startNote(id, hash, ctx, data, foods);
}

function checkinSummary(row: CheckinRow) {
  const d = parseData(row);
  return {
    id: row.id,
    week_start: row.week_start,
    week_end: row.week_end,
    decision: row.decision,
    decided_at: row.decided_at,
    note_state: row.note_state,
    target_prev: d.target_prev,
    proposed: d.proposed,
    changed: d.changed,
    confidence: d.expenditure.confidence,
    complete_days: d.complete_days,
    total_days: d.days.length,
  };
}

function checkinDetail(row: CheckinRow) {
  const data = parseData(row);
  let observations: string[] = [];
  if (row.note) {
    try {
      const parsed = JSON.parse(row.note);
      if (Array.isArray(parsed)) observations = parsed.filter((o) => typeof o === 'string');
    } catch (_) {
      /* an unreadable note is just no note */
    }
  }
  return { ...checkinSummary(row), data, summary: summaryText(data), observations };
}

// ─── The "did you log everything?" question ──────────────────────────────────

function dayQuestion(ctx: Ctx, date: string) {
  const log = ctx.days.get(date);
  const status = ctx.statusOf(date);
  const missing = missingMainMeals(log);
  const suggest: MealType =
    (['dinner', 'lunch', 'breakfast'] as MealType[]).find((m) => missing.includes(m)) ?? 'dinner';
  return {
    date,
    status,
    answer: ctx.answers.get(date) ?? null,
    kcal: Math.round(log?.kcal ?? 0),
    usual: ctx.usual,
    meals: MEAL_ORDER.map((type) => ({
      type,
      kcal: Math.round(log?.meals[type].kcal ?? 0),
      count: log?.meals[type].count ?? 0,
    })),
    missing,
    suggest_meal: suggest,
    can_complete: (log?.kcal ?? 0) > 0,
  };
}

// ─── State ───────────────────────────────────────────────────────────────────

function profileOf(row: CoachRow) {
  return {
    goal_type: row.goal_type,
    goal_weight_kg: row.goal_weight_kg,
    pace_kg_week: row.pace_kg_week,
    sex: row.sex,
    age: row.age,
    height_cm: row.height_cm,
    activity: row.activity,
  };
}

async function buildState(ctx: Ctx) {
  const { row, today, targets } = ctx;
  const latestWeight = await dbGet<WeightPoint>(
    `SELECT date, weight_kg FROM WeightEntries WHERE date <= ? ORDER BY date DESC LIMIT 1`,
    [today],
  );
  const base = {
    today,
    enabled: Boolean(row.enabled),
    offer: !row.enabled && !row.offer_seen_at,
    ai: Boolean(claude),
    profile: profileOf(row),
    targets: { calories: targets.calories, protein: targets.protein, weight_kg: targets.weight_kg },
    last_weight: latestWeight,
  };
  if (!row.enabled || !row.start_date || !row.goal_type) return base;

  const start = row.start_date;
  const checkins = await relevantCheckins(start);
  const tdee = currentTdee(row, checkins);

  const series = trendSeries(ctx.weights);
  const trendNow = series.length ? series[series.length - 1].trend_kg : null;
  const weekAgo = addDays(today, -7);
  const before = [...series].reverse().find((p) => p.date <= weekAgo);
  const trendChange = trendNow !== null && before ? Math.round((trendNow - before.trend_kg) * 10) / 10 : null;

  const todayLog = ctx.days.get(today);
  const todayComplete = Boolean(todayLog && todayLog.kcal > 0 && !looksShort(todayLog, ctx.usual));
  const streak = completeStreak(ctx.statusOf, today, start, todayComplete);

  const yesterday = addDays(today, -1);
  const yStatus = ctx.statusOf(yesterday);
  const question = yStatus === 'short' || yStatus === 'empty' ? dayQuestion(ctx, yesterday) : null;

  const monday = mondayOf(today);
  const week = dateRange(monday, addDays(monday, 6)).map((date) => ({
    date,
    status: ctx.statusOf(date),
    kcal: Math.round(ctx.days.get(date)?.kcal ?? 0),
  }));

  const current = trendNow ?? row.start_weight_kg;
  const gd = goalDate(today, row.goal_type, current, row.goal_weight_kg, row.pace_kg_week ?? 0);
  let progress: number | null = null;
  if (row.goal_type !== 'maintain' && row.start_weight_kg !== null && row.goal_weight_kg !== null && current !== null) {
    const span = row.start_weight_kg - row.goal_weight_kg;
    if (span !== 0) progress = Math.min(1, Math.max(0, (row.start_weight_kg - current) / span));
  }

  const pending = checkins.find((c) => !c.decision) ?? null;

  return {
    ...base,
    start_date: start,
    // What turning coaching off would bring back.
    restore: { calories: row.prev_calories ?? DEFAULT_CALORIES, protein: row.prev_protein ?? DEFAULT_PROTEIN },
    day_number: daysBetween(start, today) + 1,
    tdee,
    trend: {
      kg: trendNow,
      change_week: trendChange,
      series: series.slice(-180),
    },
    weighed_today: ctx.weights.some((w) => w.date === today),
    streak,
    question,
    week,
    goal: {
      type: row.goal_type,
      weight_kg: row.goal_weight_kg,
      pace_kg_week: row.pace_kg_week ?? 0,
      start_weight_kg: row.start_weight_kg,
      current_kg: current,
      date: gd?.date ?? null,
      remaining_kg: gd?.remaining_kg ?? null,
      progress,
    },
    checkin: pending ? checkinSummary(pending) : null,
    checkins: checkins.slice(0, 26).map(checkinSummary),
    next_checkin: addDays(monday, 7),
  };
}

async function freshState(today: string) {
  const ctx = await loadCtx(today);
  await ensureCheckin(ctx);
  return buildState(ctx);
}

function fail(res: Response, where: string, err: unknown): void {
  logger.error(`[error] ${where}`, err);
  res.status(500).json({ error: 'The coach could not do that. Try again.' });
}

router.get('/state', (req: Request, res: Response) => {
  locked(() => freshState(resolveToday(req)))
    .then((state) => res.json(state))
    .catch((err) => fail(res, 'GET /api/coach/state', err));
});

// ─── Offer ───────────────────────────────────────────────────────────────────

router.post('/offer/dismiss', (req: Request, res: Response) => {
  locked(async () => {
    await loadRow();
    await dbRun(
      `UPDATE CoachState SET offer_seen_at = COALESCE(offer_seen_at, CURRENT_TIMESTAMP) WHERE id = 1`,
    );
    emitCoach();
    return freshState(resolveToday(req));
  })
    .then((state) => res.json(state))
    .catch((err) => fail(res, 'POST /api/coach/offer/dismiss', err));
});

// ─── Profile: validate, preview, enable, edit, disable ───────────────────────

interface Profile {
  goal_type: GoalType;
  goal_weight_kg: number | null;
  pace_kg_week: number;
  sex: Sex;
  age: number;
  height_cm: number;
  activity: Activity;
  weight_kg: number;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function parseProfile(body: Record<string, unknown>, fallbackWeight: number | null): Profile | string {
  const goal = body.goal_type;
  if (goal !== 'lose' && goal !== 'maintain' && goal !== 'gain') return 'Choose lose, maintain or gain.';
  const sex = body.sex;
  if (sex !== 'male' && sex !== 'female') return 'Choose male or female.';
  const activity = body.activity;
  if (activity !== 'low' && activity !== 'mid' && activity !== 'high') return 'Choose how active your day is.';

  const age = num(body.age);
  if (age === null || !Number.isInteger(age) || age < 18 || age > 100) return 'Enter your age in years (18 to 100).';
  const height = num(body.height_cm);
  if (height === null || height < 120 || height > 230) return 'Enter your height in cm (120 to 230).';
  const weight = num(body.weight_kg) ?? fallbackWeight;
  if (weight === null || weight < 30 || weight > 300) return 'Enter your weight in kg (30 to 300).';

  let goalWeight: number | null = null;
  let pace = 0;
  if (goal !== 'maintain') {
    goalWeight = num(body.goal_weight_kg);
    if (goalWeight === null || goalWeight < 30 || goalWeight > 300) return 'Enter a goal weight in kg (30 to 300).';
    if (goal === 'lose' && goalWeight >= weight) return 'To lose weight the goal weight must be under your weight now.';
    if (goal === 'gain' && goalWeight <= weight) return 'To gain weight the goal weight must be over your weight now.';
    const p = num(body.pace_kg_week);
    if (p === null || p < 0.1 || p > 1) return 'Choose a pace between 0.1 and 1 kg a week.';
    pace = Math.round(p * 100) / 100;
  }
  return {
    goal_type: goal,
    goal_weight_kg: goalWeight === null ? null : Math.round(goalWeight * 10) / 10,
    pace_kg_week: pace,
    sex,
    age,
    height_cm: Math.round(height * 10) / 10,
    activity,
    weight_kg: Math.round(weight * 10) / 10,
  };
}

function startingNumbers(p: Profile, targets: Targets, tdeeOverride?: number) {
  const estimate = estimateTdee(p);
  const tdee = tdeeOverride ?? estimate;
  const t = targetCalories(tdee, p.goal_type, p.pace_kg_week, p.sex);
  return {
    estimate_tdee: estimate,
    tdee,
    calories: t.calories,
    floored: t.floored,
    protein: proteinSuggestion(targets.protein, p.goal_type, p.goal_weight_kg, p.weight_kg),
    current: { calories: targets.calories, protein: targets.protein },
  };
}

/** What saving new settings does to the calorie goal. It only moves when the
 *  goal or pace changed, or when the burn is still the starting estimate and
 *  the new details change that estimate; otherwise the person's number stays. */
function caloriesAfterEdit(
  row: CoachRow,
  p: Profile,
  targets: Targets,
  tdee: { value: number; source: 'estimate' | 'calculated' },
): { calories: number; floored: boolean; basis: number } {
  const estimate = estimateTdee(p);
  const basis = tdee.source === 'estimate' ? estimate : tdee.value;
  const goalChanged = p.goal_type !== row.goal_type || p.pace_kg_week !== (row.pace_kg_week ?? 0);
  const basisChanged = tdee.source === 'estimate' && estimate !== row.estimate_tdee;
  if (!goalChanged && !basisChanged) return { calories: targets.calories, floored: false, basis };
  const t = targetCalories(basis, p.goal_type, p.pace_kg_week, p.sex);
  return { calories: t.calories, floored: t.floored, basis };
}

async function latestWeightKg(today: string): Promise<number | null> {
  const w = await dbGet<{ weight_kg: number }>(
    `SELECT weight_kg FROM WeightEntries WHERE date <= ? ORDER BY date DESC LIMIT 1`,
    [today],
  );
  return w?.weight_kg ?? null;
}

router.post('/preview', (req: Request, res: Response) => {
  (async () => {
    const today = resolveToday(req);
    const row = await loadRow();
    const targets = await loadTargets();
    const body = (req.body || {}) as Record<string, unknown>;
    const p = parseProfile(body, row.enabled ? await latestWeightKg(today) ?? row.start_weight_kg : null);
    if (typeof p === 'string') return res.status(400).json({ error: p });
    if (row.enabled && row.start_date) {
      // Editing: say exactly what saving would do.
      const tdee = currentTdee(row, await relevantCheckins(row.start_date));
      const after = caloriesAfterEdit(row, p, targets, tdee);
      return res.json({
        ...startingNumbers(p, targets, after.basis),
        calories: after.calories,
        floored: after.floored,
      });
    }
    res.json(startingNumbers(p, targets));
  })().catch((err) => fail(res, 'POST /api/coach/preview', err));
});

router.post('/enable', (req: Request, res: Response) => {
  locked(async () => {
    const today = resolveToday(req);
    const row = await loadRow();
    if (row.enabled) return { status: 409, body: { error: 'Coaching is already on.' } };
    const body = (req.body || {}) as Record<string, unknown>;
    const p = parseProfile(body, null);
    if (typeof p === 'string') return { status: 400, body: { error: p } };

    const targets = await loadTargets();
    const numbers = startingNumbers(p, targets);
    let calories = numbers.calories;
    if (body.calories !== undefined && body.calories !== null) {
      const chosen = num(body.calories);
      if (chosen === null || chosen < 800 || chosen > 6000) {
        return { status: 400, body: { error: 'Calories must be between 800 and 6,000.' } };
      }
      calories = Math.round(chosen);
    }

    // "Weight now" is today's weigh-in unless there already is one.
    const weighed = await dbGet<{ id: number }>(`SELECT id FROM WeightEntries WHERE date = ?`, [today]);
    if (!weighed) {
      await dbRun(`INSERT INTO WeightEntries (date, weight_kg) VALUES (?, ?)`, [today, p.weight_kg]);
      const entry = await dbGet(`SELECT id, date, weight_kg, created_at FROM WeightEntries WHERE date = ?`, [today]);
      try {
        getIo().emit('weight-updated', entry);
      } catch (_) {
        /* best-effort */
      }
      void syncWeightGoal(p.weight_kg);
    }

    const raw = await dbGet<{ calories: number | null; protein: number | null }>(
      `SELECT calories, protein FROM Goals WHERE id = 1`,
    );
    await dbRun(
      `UPDATE CoachState SET enabled = 1, offer_seen_at = COALESCE(offer_seen_at, CURRENT_TIMESTAMP),
         start_date = ?, goal_type = ?, goal_weight_kg = ?, pace_kg_week = ?, sex = ?, age = ?,
         height_cm = ?, activity = ?, start_weight_kg = ?, estimate_tdee = ?,
         prev_calories = ?, prev_protein = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`,
      [
        today, p.goal_type, p.goal_weight_kg, p.pace_kg_week, p.sex, p.age,
        p.height_cm, p.activity, p.weight_kg, numbers.estimate_tdee,
        raw?.calories ?? null, raw?.protein ?? null,
      ],
    );
    const goalFields: Record<string, number | null> = { calories };
    if (p.goal_weight_kg !== null) goalFields.weight_kg = p.goal_weight_kg;
    await setGoals(goalFields);
    emitCoach();
    return { status: 200, body: await freshState(today) };
  })
    .then((r) => res.status(r.status).json(r.body))
    .catch((err) => fail(res, 'POST /api/coach/enable', err));
});

router.put('/settings', (req: Request, res: Response) => {
  locked(async () => {
    const today = resolveToday(req);
    const row = await loadRow();
    if (!row.enabled || !row.start_date) return { status: 409, body: { error: 'Coaching is off.' } };
    const weight = (await latestWeightKg(today)) ?? row.start_weight_kg;
    const p = parseProfile((req.body || {}) as Record<string, unknown>, weight);
    if (typeof p === 'string') return { status: 400, body: { error: p } };

    const targets = await loadTargets();
    const tdee = currentTdee(row, await relevantCheckins(row.start_date));
    const estimate = estimateTdee(p);
    await dbRun(
      `UPDATE CoachState SET goal_type = ?, goal_weight_kg = ?, pace_kg_week = ?, sex = ?, age = ?,
         height_cm = ?, activity = ?, estimate_tdee = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1`,
      [p.goal_type, p.goal_weight_kg, p.pace_kg_week, p.sex, p.age, p.height_cm, p.activity, estimate],
    );

    const goalFields: Record<string, number | null> = {};
    const after = caloriesAfterEdit(row, p, targets, tdee);
    if (after.calories !== targets.calories) goalFields.calories = after.calories;
    if (p.goal_weight_kg !== null && p.goal_weight_kg !== targets.weight_kg) goalFields.weight_kg = p.goal_weight_kg;
    await setGoals(goalFields);
    emitCoach();
    return { status: 200, body: await freshState(today) };
  })
    .then((r) => res.status(r.status).json(r.body))
    .catch((err) => fail(res, 'PUT /api/coach/settings', err));
});

router.post('/disable', (req: Request, res: Response) => {
  locked(async () => {
    const today = resolveToday(req);
    const row = await loadRow();
    if (!row.enabled) return freshState(today);
    await dbRun(`UPDATE CoachState SET enabled = 0, updated_at = CURRENT_TIMESTAMP WHERE id = 1`);
    await dbRun(
      `UPDATE CoachCheckins SET decision = 'expired', decided_at = CURRENT_TIMESTAMP WHERE decision IS NULL`,
    );
    // Back to the goals from before coaching (an unset goal goes back to unset).
    await setGoals({ calories: row.prev_calories, protein: row.prev_protein });
    emitCoach();
    return freshState(today);
  })
    .then((state) => res.json(state))
    .catch((err) => fail(res, 'POST /api/coach/disable', err));
});

// ─── Days ────────────────────────────────────────────────────────────────────

router.get('/day/:date', (req: Request, res: Response) => {
  (async () => {
    const today = resolveToday(req);
    const date = req.params.date;
    const ctx = await loadCtx(today);
    if (!ctx.row.enabled || !ctx.row.start_date) return res.status(409).json({ error: 'Coaching is off.' });
    if (!isIsoDate(date) || date < ctx.row.start_date || date >= today) {
      return res.status(400).json({ error: 'That day is not one the coach covers.' });
    }
    res.json(dayQuestion(ctx, date));
  })().catch((err) => fail(res, 'GET /api/coach/day', err));
});

router.post('/day/:date', (req: Request, res: Response) => {
  locked(async () => {
    const today = resolveToday(req);
    const date = req.params.date;
    const ctx = await loadCtx(today);
    if (!ctx.row.enabled || !ctx.row.start_date) return { status: 409, body: { error: 'Coaching is off.' } };
    if (!isIsoDate(date) || date < ctx.row.start_date || date >= today) {
      return { status: 400, body: { error: 'That day is not one the coach covers.' } };
    }
    const answer = (req.body || {}).answer as unknown;
    if (answer === null) {
      await dbRun(`DELETE FROM CoachDays WHERE date = ?`, [date]);
    } else if (answer === 'complete' || answer === 'skip') {
      if (answer === 'complete' && !((ctx.days.get(date)?.kcal ?? 0) > 0)) {
        return { status: 400, body: { error: 'Nothing is logged on that day, so it cannot count as a full day.' } };
      }
      await dbRun(
        `INSERT INTO CoachDays (date, answer, answered_at) VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(date) DO UPDATE SET answer = excluded.answer, answered_at = CURRENT_TIMESTAMP`,
        [date, answer],
      );
    } else {
      return { status: 400, body: { error: 'Answer must be complete, skip or null.' } };
    }
    emitCoach();
    return { status: 200, body: await freshState(today) };
  })
    .then((r) => res.status(r.status).json(r.body))
    .catch((err) => fail(res, 'POST /api/coach/day', err));
});

// ─── Check-ins ───────────────────────────────────────────────────────────────

router.get('/checkins/:id', (req: Request, res: Response) => {
  (async () => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
    // Refresh first so an open check-in shows the latest numbers.
    await locked(() => freshState(resolveToday(req)));
    const row = await dbGet<CheckinRow>(`SELECT * FROM CoachCheckins WHERE id = ?`, [id]);
    if (!row) return res.status(404).json({ error: 'Check-in not found' });
    res.json(checkinDetail(row));
  })().catch((err) => fail(res, 'GET /api/coach/checkins/:id', err));
});

router.post('/checkins/:id/decision', (req: Request, res: Response) => {
  locked(async () => {
    const today = resolveToday(req);
    const id = Number(req.params.id);
    const decision = (req.body || {}).decision as unknown;
    if (!Number.isInteger(id)) return { status: 400, body: { error: 'Invalid id' } };
    if (decision !== 'accept' && decision !== 'keep') {
      return { status: 400, body: { error: 'Decision must be accept or keep.' } };
    }
    const coach = await loadRow();
    if (!coach.enabled) return { status: 409, body: { error: 'Coaching is off.' } };
    const row = await dbGet<CheckinRow>(`SELECT * FROM CoachCheckins WHERE id = ?`, [id]);
    if (!row) return { status: 404, body: { error: 'Check-in not found' } };
    if (row.decision) return { status: 409, body: { error: 'This check-in is already closed.' } };

    const data = parseData(row);
    await dbRun(
      `UPDATE CoachCheckins SET decision = ?, decided_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [decision === 'accept' ? 'accepted' : 'kept', id],
    );
    if (decision === 'accept') {
      await setGoals({ calories: data.proposed.calories, protein: data.proposed.protein });
    }
    emitCoach();
    return { status: 200, body: await freshState(today) };
  })
    .then((r) => res.status(r.status).json(r.body))
    .catch((err) => fail(res, 'POST /api/coach/checkins/:id/decision', err));
});

// ─── Hourly: have Monday's check-in ready before the app is opened ───────────

export function startCoachTimer(): void {
  const tick = () => {
    locked(() => freshState(serverToday())).catch((err: Error) =>
      logger.warn(`[coach] hourly check failed: ${err.message}`),
    );
  };
  setTimeout(tick, 30_000).unref();
  setInterval(tick, 60 * 60 * 1000).unref();
}

export default router;
