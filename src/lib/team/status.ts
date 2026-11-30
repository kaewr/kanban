// FR-33 "ทีมวันนี้": typed view of team_day_status() (BR-61, BR-62).
import type { TaskStatus, YearType } from "@/types/domain";

/** done = recorded, missing = working day without a record, leave = on leave, off = weekend / holiday. */
export type DayMark = "done" | "missing" | "leave" | "off";

export type StaleTask = { id: string; title: string; status: TaskStatus; idleDays: number };

export type TeamPerson = {
  id: string;
  username: string;
  displayName: string;
  unitId: string | null;
  unitName: string | null;
  /** BR-31: the person's own year type, to open their board in the right year. */
  yearType: YearType;
  status: DayMark;
  leaveType: string | null;
  lastAt: string | null;
  created: number;
  moved: number;
  completed: number;
  edits: number;
  missingStreak: number;
  strip: { day: string; status: DayMark }[];
  stale: StaleTask[];
};

export type TeamDay = {
  date: string;
  workday: boolean;
  holiday: string | null;
  staleDays: { inProgress: number; review: number };
  people: TeamPerson[];
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const MARKS: readonly DayMark[] = ["done", "missing", "leave", "off"];
const mark = (v: unknown): DayMark => (MARKS.includes(v as DayMark) ? (v as DayMark) : "missing");

export function parseTeamDay(raw: unknown): TeamDay {
  const root = obj(raw);
  const stale = obj(root.stale_days);
  return {
    date: str(root.date) ?? "",
    workday: root.workday === true,
    holiday: str(root.holiday),
    staleDays: { inProgress: num(stale.in_progress) || 3, review: num(stale.review) || 2 },
    people: arr(root.people).map((p) => {
      const o = obj(p);
      return {
        id: str(o.id) ?? "",
        username: str(o.username) ?? "",
        displayName: str(o.display_name) ?? "",
        unitId: str(o.unit_id),
        unitName: str(o.unit_name),
        yearType: o.year_type === "calendar" ? "calendar" : "fiscal",
        status: mark(o.status),
        leaveType: str(o.leave_type),
        lastAt: str(o.last_at),
        created: num(o.created),
        moved: num(o.moved),
        completed: num(o.completed),
        edits: num(o.edits),
        missingStreak: num(o.missing_streak),
        strip: arr(o.strip).map((s) => ({ day: str(obj(s).day) ?? "", status: mark(obj(s).status) })),
        stale: arr(o.stale).map((s) => {
          const t = obj(s);
          return {
            id: str(t.id) ?? "",
            title: str(t.title) ?? "",
            status: (str(t.status) ?? "in_progress") as TaskStatus,
            idleDays: num(t.idle_days),
          };
        }),
      };
    }),
  };
}

/** Counts per mark for the summary line. */
export function summarizeTeam(people: readonly Pick<TeamPerson, "status">[]): Record<DayMark, number> {
  const counts: Record<DayMark, number> = { done: 0, missing: 0, leave: 0, off: 0 };
  for (const p of people) counts[p.status]++;
  return counts;
}

/** YYYY-MM-DD shifted by whole days (calendar arithmetic, no time zone involved). */
export function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}
