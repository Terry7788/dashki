// server/src/coach-note.ts
//
// The one place the coach uses AI: Claude reads the week's food and writes a
// few short observations about meal patterns and protein. The numbers and the
// proposed targets come from coach.ts and are never Claude's to change.

import { askJson, claude, CLAUDE_COACH_MODEL } from './claude';
import type { CheckinData, MealType } from './coach';
import { weekdayName } from './coach';

export interface WeekFood {
  date: string;
  meal: MealType;
  name: string;
  kcal: number;
  protein: number;
}

export interface NoteInput {
  checkin: CheckinData;
  foods: WeekFood[];
  /** Days since coaching began that were not fully logged, oldest first. */
  gaps: Array<{ date: string; missing: MealType[] }>;
}

const SYSTEM = `You are the review writer inside a calorie-tracking app's weekly check-in.
The app has already calculated every number and target. You only add observations about what the person ate.

Rules:
- Write to the person as "you". Straight and short. Plain words. No praise, no pep talk, no emoji, no exclamation marks.
- 1 or 2 observations, the most useful first, each one or two sentences, each under 220 characters.
- Only state numbers that are in the data, or simple counts you can make from it. Never invent a number.
- Look for: which meal goes unlogged and on which weekdays, weekday against weekend differences, where protein is low across the day, foods that carry most of the calories.
- If protein is under target, name the meal where it is lowest and suggest more of a protein food the person already eats that week.
- Do not give a calorie or protein target, do not comment on the burn calculation, and do not give medical advice.
- If there is nothing useful to say, return an empty list.

Reply with JSON only: {"observations": ["...", "..."]}`;

function buildPrompt({ checkin, foods, gaps }: NoteInput): string {
  const days = checkin.days.map((d) => ({
    day: weekdayName(d.date),
    date: d.date,
    status: d.status === 'complete' ? 'fully logged' : 'left out (looked partly logged or not logged)',
    kcal: d.kcal,
    protein_g: d.protein,
    meals_with_nothing_logged: d.missing,
    foods: foods
      .filter((f) => f.date === d.date)
      .map((f) => `${f.meal}: ${f.name} (${Math.round(f.kcal)} kcal, ${Math.round(f.protein)} g protein)`),
  }));
  const data = {
    week: `${checkin.week_start} to ${checkin.week_end}`,
    protein_target_g: checkin.target_prev.protein,
    calorie_target: checkin.target_prev.calories,
    average_protein_g_on_full_days: checkin.protein_avg,
    average_per_meal_on_full_days: checkin.meal_avg,
    days,
    earlier_days_not_fully_logged: gaps
      .filter((g) => g.date < checkin.week_start)
      .map((g) => ({ day: weekdayName(g.date), date: g.date, meals_with_nothing_logged: g.missing })),
  };
  return `This week's data:\n${JSON.stringify(data, null, 1)}`;
}

/** Returns the observations, or throws when Claude is not set up or fails. */
export async function writeObservations(input: NoteInput): Promise<string[]> {
  if (!claude) throw new Error('Claude API key not configured');
  const text = await askJson({ system: SYSTEM, prompt: buildPrompt(input), model: CLAUDE_COACH_MODEL });
  const parsed = JSON.parse(text) as { observations?: unknown };
  if (!Array.isArray(parsed.observations)) return [];
  return parsed.observations
    .filter((o): o is string => typeof o === 'string')
    .map((o) => o.trim())
    .filter((o) => o.length > 0 && o.length <= 400)
    .slice(0, 2);
}
