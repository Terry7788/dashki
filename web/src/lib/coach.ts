'use client';

// AI Smart Coach: types, API calls and the shared state hook.
// The numbers all come from the server (server/src/coach.ts); nothing is
// worked out in the browser.

import { useCallback, useEffect, useState } from 'react';
import { useSocketEvent } from './useSocketEvent';
import type { MealType } from './types';

const BASE_URL = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') || 'http://localhost:4000';

export type GoalType = 'lose' | 'maintain' | 'gain';
export type Sex = 'male' | 'female';
export type Activity = 'low' | 'mid' | 'high';
export type DayStatus = 'complete' | 'short' | 'empty' | 'skipped' | 'today' | 'off';
export type Confidence = 'none' | 'low' | 'medium' | 'high';

export interface CoachProfile {
  goal_type: GoalType | null;
  goal_weight_kg: number | null;
  pace_kg_week: number | null;
  sex: Sex | null;
  age: number | null;
  height_cm: number | null;
  activity: Activity | null;
}

export interface DayQuestion {
  date: string;
  status: DayStatus;
  answer: 'complete' | 'skip' | null;
  kcal: number;
  usual: number;
  meals: { type: MealType; kcal: number; count: number }[];
  missing: MealType[];
  suggest_meal: MealType;
  can_complete: boolean;
}

export interface CheckinSummary {
  id: number;
  week_start: string;
  week_end: string;
  decision: 'accepted' | 'kept' | 'expired' | null;
  decided_at: string | null;
  note_state: 'pending' | 'ready' | 'failed' | 'off';
  target_prev: { calories: number; protein: number };
  proposed: { calories: number; protein: number };
  changed: boolean;
  confidence: Confidence;
  complete_days: number;
  total_days: number;
}

export interface CheckinDay {
  date: string;
  status: DayStatus;
  kcal: number;
  protein: number;
  missing: MealType[];
}

export interface CheckinDetail extends CheckinSummary {
  summary: string[];
  observations: string[];
  data: {
    days: CheckinDay[];
    weigh_ins_week: number;
    window: { from: string; to: string; days: number };
    expenditure: {
      tdee: number;
      raw: number | null;
      confidence: Confidence;
      complete_days: number;
      weigh_ins: number;
      avg_intake: number | null;
      kg_per_week: number | null;
    };
    tdee_prev: number;
    trend_kg: number | null;
    floored: boolean;
    goal: { type: GoalType; weight_kg: number | null; pace_kg_week: number; date: string | null; remaining_kg: number | null };
  };
}

export interface CoachState {
  today: string;
  enabled: boolean;
  offer: boolean;
  ai: boolean;
  profile: CoachProfile;
  targets: { calories: number; protein: number; weight_kg: number | null };
  last_weight: { date: string; weight_kg: number } | null;
  // Everything below is only there while coaching is on.
  start_date?: string;
  restore?: { calories: number; protein: number };
  day_number?: number;
  tdee?: { value: number; source: 'estimate' | 'calculated'; confidence: Confidence };
  trend?: { kg: number | null; change_week: number | null; series: { date: string; weight_kg: number; trend_kg: number }[] };
  weighed_today?: boolean;
  streak?: { days: number; today: boolean };
  question?: DayQuestion | null;
  week?: { date: string; status: DayStatus; kcal: number }[];
  goal?: {
    type: GoalType;
    weight_kg: number | null;
    pace_kg_week: number;
    start_weight_kg: number | null;
    current_kg: number | null;
    date: string | null;
    remaining_kg: number | null;
    progress: number | null;
  };
  checkin?: CheckinSummary | null;
  checkins?: CheckinSummary[];
  next_checkin?: string;
}

export interface CoachPreview {
  estimate_tdee: number;
  tdee: number;
  calories: number;
  floored: boolean;
  protein: number;
  current: { calories: number; protein: number };
}

export interface ProfileInput {
  goal_type: GoalType;
  goal_weight_kg: number | null;
  pace_kg_week: number | null;
  sex: Sex;
  age: number;
  height_cm: number;
  activity: Activity;
  weight_kg?: number;
}

// ─── Dates ───────────────────────────────────────────────────────────────────

export function localToday(): string {
  return new Date().toLocaleString('en-CA').split(',')[0];
}

function parse(iso: string): Date {
  return new Date(iso + 'T12:00:00');
}

export function weekdayLong(iso: string): string {
  return parse(iso).toLocaleDateString('en-AU', { weekday: 'long' });
}

export function weekdayShort(iso: string): string {
  return parse(iso).toLocaleDateString('en-AU', { weekday: 'short' });
}

/** "30 Nov" */
export function dayMonth(iso: string): string {
  return parse(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}

/** "Tuesday 1 December" */
export function fullDay(iso: string): string {
  return parse(iso).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
}

/** "23 to 29 November", or "30 November to 6 December" across months. */
export function weekRange(from: string, to: string): string {
  const a = parse(from);
  const b = parse(to);
  const month = (d: Date) => d.toLocaleDateString('en-AU', { month: 'long' });
  if (a.getMonth() === b.getMonth()) return `${a.getDate()} to ${b.getDate()} ${month(b)}`;
  return `${a.getDate()} ${month(a)} to ${b.getDate()} ${month(b)}`;
}

export const fmtKcal = (n: number) => Math.round(n).toLocaleString('en-US');

/** 2,310 → "2.3k" for the narrow week strip. */
export function shortKcal(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

// ─── API ─────────────────────────────────────────────────────────────────────

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${BASE_URL}/api/coach${path}${sep}today=${localToday()}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    let message = 'The coach could not do that. Try again.';
    try {
      const b = await res.json();
      message = b.error || b.message || message;
    } catch {
      // keep the default message
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export const getCoachState = () => call<CoachState>('/state');
export const dismissCoachOffer = () => call<CoachState>('/offer/dismiss', 'POST', {});
export const previewCoach = (p: ProfileInput) => call<CoachPreview>('/preview', 'POST', p);
export const enableCoach = (p: ProfileInput & { calories?: number }) => call<CoachState>('/enable', 'POST', p);
export const updateCoachSettings = (p: ProfileInput) => call<CoachState>('/settings', 'PUT', p);
export const disableCoach = () => call<CoachState>('/disable', 'POST', {});
export const getCoachDay = (date: string) => call<DayQuestion>(`/day/${date}`);
export const answerCoachDay = (date: string, answer: 'complete' | 'skip' | null) =>
  call<CoachState>(`/day/${date}`, 'POST', { answer });
export const getCheckin = (id: number) => call<CheckinDetail>(`/checkins/${id}`);
export const decideCheckin = (id: number, decision: 'accept' | 'keep') =>
  call<CoachState>(`/checkins/${id}/decision`, 'POST', { decision });

// ─── Shared state ────────────────────────────────────────────────────────────
// One copy for the whole page: the shell (the offer), the sidebar and the page
// itself all read it, and one request serves them all.

let shared: CoachState | null = null;
const listeners = new Set<(s: CoachState) => void>();
let inFlight: Promise<void> | null = null;
let again = false;

export function publishCoach(state: CoachState): void {
  shared = state;
  listeners.forEach((fn) => fn(state));
}

export function refreshCoach(): void {
  if (inFlight) {
    // Something changed while a request was out: ask once more when it lands.
    again = true;
    return;
  }
  inFlight = getCoachState()
    .then(publishCoach)
    .catch(() => {
      // Leave whatever is on screen: the coach is an extra, never a blocker.
    })
    .finally(() => {
      inFlight = null;
      if (again) {
        again = false;
        refreshCoach();
      }
    });
}

/** The coach state, kept fresh when food, weight, goals or the coach itself
 *  change (on this device or another). Null until the first load, and it stays
 *  null if the API cannot be reached: every caller then shows the app as it
 *  is without coaching. */
export function useCoach(): CoachState | null {
  const [state, setState] = useState<CoachState | null>(shared);
  useEffect(() => {
    listeners.add(setState);
    if (shared) setState(shared);
    refreshCoach();
    return () => {
      listeners.delete(setState);
    };
  }, []);
  const refresh = useCallback(() => refreshCoach(), []);
  useSocketEvent('coach-updated', refresh);
  useSocketEvent('journal-entry-created', refresh);
  useSocketEvent('journal-entry-updated', refresh);
  useSocketEvent('journal-entry-deleted', refresh);
  useSocketEvent('weight-updated', refresh);
  useSocketEvent('weight-deleted', refresh);
  useSocketEvent('goals-updated', refresh);
  return state;
}
