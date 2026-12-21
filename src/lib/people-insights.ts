// People insights: an activity score (0–100), a level and flags, worked out from a person's figures for a period
// (see peopleReport). Rule based and explainable: five parts of 20 points each, every part capped. The targets
// below are the knobs to tune.
import { todayRiyadh } from "./meetings";
import type { Period, PersonRow } from "./people";

/** Share of working days a fully active person uses the app / writes a daily log. */
const ACTIVE_DAYS_TARGET = 0.8;
const LOG_DAYS_TARGET = 0.8;
/** Per 30 days of the period. */
const MEETINGS_TARGET = 4;
const BUSINESS_ACTIONS_TARGET = 8;
/** A bid won counts as this many client / bid actions. */
const WIN_WEIGHT = 4;
/** Flag thresholds. */
const NO_SIGN_IN_DAYS = 14;
const OVERDUE_FLAG = 3;
const DROP_FLAG = 20;

const DAY_MS = 86400_000;
const dayOf = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** Sunday–Thursday days in the period, up to today (the Saudi working week). At least 1. */
export function workingDays(p: Period) {
  const last = Math.min(dayOf(p.to), dayOf(todayRiyadh()));
  let n = 0;
  for (let t = dayOf(p.from); t <= last; t += DAY_MS) {
    const wd = new Date(t).getUTCDay();
    if (wd !== 5 && wd !== 6) n++;
  }
  return Math.max(1, n);
}
/** Calendar days in the period, up to today, ÷ 30: scales the per-30-day targets. */
const monthsIn = (p: Period) => Math.max(1, (Math.min(dayOf(p.to), dayOf(todayRiyadh())) - dayOf(p.from)) / DAY_MS + 1) / 30;

type Figures = Pick<PersonRow, "activeDays" | "meetingsHeld" | "logDays" | "tasksDone" | "overdue" | "businessActions" | "won">;
export type ScorePart = { key: string; label: string; points: number; detail: string };

const part = (ratio: number) => Math.round(Math.max(0, Math.min(1, ratio)) * 20);

export function scorePerson(r: Figures, p: Period) {
  const wd = workingDays(p);
  const months = monthsIn(p);
  const meetTarget = Math.max(1, Math.round(MEETINGS_TARGET * months));
  const bizTarget = Math.max(1, Math.round(BUSINESS_ACTIONS_TARGET * months));
  const tasks = r.tasksDone + r.overdue;
  const parts: ScorePart[] = [
    { key: "usage", label: "Uses the app", points: part(r.activeDays / (wd * ACTIVE_DAYS_TARGET)), detail: `Active ${r.activeDays} of ${wd} working days` },
    { key: "meetings", label: "Meetings held", points: part(r.meetingsHeld / meetTarget), detail: `${r.meetingsHeld} held · target ${meetTarget}` },
    { key: "log", label: "Daily log", points: part(r.logDays / (wd * LOG_DAYS_TARGET)), detail: `Written on ${r.logDays} of ${wd} working days` },
    {
      key: "tasks",
      label: "Follow-through",
      // No tasks at all is neutral (not perfect), and nothing for someone who wasn't active at all
      points: tasks ? part(r.tasksDone / tasks) : r.activeDays ? 10 : 0,
      detail: tasks ? `${r.tasksDone} done · ${r.overdue} overdue` : "No tasks due or done",
    },
    {
      key: "pipeline",
      label: "Clients & bids",
      points: part((r.businessActions + r.won * WIN_WEIGHT) / bizTarget),
      detail: `${r.businessActions} client / bid updates${r.won ? ` · ${r.won} won` : ""} · target ${bizTarget}`,
    },
  ];
  return { score: parts.reduce((a, x) => a + x.points, 0), parts };
}

export const LEVELS = [
  { key: "active", label: "Active", min: 70, tone: "green" },
  { key: "moderate", label: "Moderate", min: 40, tone: "amber" },
  { key: "low", label: "Low", min: 1, tone: "red" },
  { key: "inactive", label: "Inactive", min: 0, tone: "gray" },
] as const;
export type Level = (typeof LEVELS)[number];
export const levelOf = (score: number): Level => LEVELS.find((l) => score >= l.min) ?? LEVELS[LEVELS.length - 1];

export const FLAGS = {
  nosignin: `No sign-in for ${NO_SIGN_IN_DAYS}+ days`,
  nomeetings: "No meetings in the period",
  nolog: "No daily log in the period",
  overdue: `${OVERDUE_FLAG}+ overdue tasks`,
  stalebids: "Open bids not updated for 30+ days",
  dropped: `Score down ${DROP_FLAG}+ points`,
} as const;
export type FlagKey = keyof typeof FLAGS;

type FlagFigures = Figures & Pick<PersonRow, "lastLoginAt" | "meetings" | "staleBids">;
export function flagsFor(r: FlagFigures, score: number, previous: number | null): FlagKey[] {
  const out: FlagKey[] = [];
  if (!r.lastLoginAt || Date.now() - r.lastLoginAt.getTime() > NO_SIGN_IN_DAYS * DAY_MS) out.push("nosignin");
  if (!r.meetings) out.push("nomeetings");
  if (!r.logDays) out.push("nolog");
  if (r.overdue >= OVERDUE_FLAG) out.push("overdue");
  if (r.staleBids) out.push("stalebids");
  if (previous !== null && score - previous <= -DROP_FLAG) out.push("dropped");
  return out;
}

/** Score, level, trend and flags for each row, given the same people's rows for the previous period. */
export function withInsights<R extends FlagFigures & { id: number }>(rows: R[], prevRows: (Figures & { id: number })[], p: Period, prev: Period) {
  const before = new Map(prevRows.map((r) => [r.id, scorePerson(r, prev).score]));
  return rows.map((r) => {
    const { score, parts } = scorePerson(r, p);
    const previous = before.get(r.id) ?? null;
    return { ...r, score, parts, level: levelOf(score), previous, flags: flagsFor(r, score, previous) };
  });
}
