import {
  AlertTriangleIcon,
  CalendarOffIcon,
  CheckCircle2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  KanbanIcon,
  ListChecksIcon,
  MoonIcon,
  UsersRoundIcon,
} from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireProfile } from "@/lib/auth";
import { STATUS_LABEL } from "@/lib/board/constants";
import { bangkokDate, formatThaiWeekdayDate } from "@/lib/board/dates";
import { parseDayParam } from "@/lib/board/filter";
import { boardYearOfDay } from "@/lib/board/year";
import { LEAVE_LABEL, LEAVE_TYPES, type LeaveType } from "@/lib/leave/rules";
import { managesOthers } from "@/lib/roles";
import { boardHref, ROUTES } from "@/lib/routes";
import { createClient } from "@/lib/supabase/server";
import { loadTeamDay } from "@/lib/team/load";
import { shiftDay, summarizeTeam, type DayMark, type TeamPerson } from "@/lib/team/status";
import { cn } from "@/lib/utils";
import { TeamFilters } from "./team-filters";

export const metadata = { title: "ทีมวันนี้ | Kanban Board บันทึกงาน" };
// Every page reads the session per request, so it cannot be an instant navigation.
export const instant = false;

const time = (instant: string) =>
  new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" }).format(
    new Date(instant),
  );
const leaveLabel = (type: string | null) =>
  type && (LEAVE_TYPES as readonly string[]).includes(type) ? LEAVE_LABEL[type as LeaveType] : "ลา";

const MARK_STYLE: Record<DayMark, { dot: string; label: string }> = {
  done: { dot: "bg-emerald-500", label: "บันทึกแล้ว" },
  missing: { dot: "bg-transparent ring-2 ring-inset ring-amber-500", label: "ไม่ได้บันทึก" },
  leave: { dot: "bg-sky-400", label: "ลา" },
  off: { dot: "bg-muted", label: "วันหยุด" },
};

function DayStatus({ person }: { person: TeamPerson }) {
  switch (person.status) {
    case "done":
      return (
        <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-300">
          <CheckCircle2Icon className="size-4" aria-hidden />
          บันทึกแล้ว{person.lastAt ? ` ${time(person.lastAt)}` : ""}
        </span>
      );
    case "missing":
      return (
        <span className="flex flex-col">
          <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-300">
            <AlertTriangleIcon className="size-4" aria-hidden />
            ยังไม่บันทึก
          </span>
          {person.missingStreak > 1 && (
            <span className="text-xs text-amber-700 dark:text-amber-300" data-testid="missing-streak">
              ไม่ได้บันทึก {person.missingStreak} วันทำการ
            </span>
          )}
        </span>
      );
    case "leave":
      return (
        <span className="inline-flex items-center gap-1.5 text-sky-700 dark:text-sky-300">
          <CalendarOffIcon className="size-4" aria-hidden />
          {leaveLabel(person.leaveType)}
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <MoonIcon className="size-4" aria-hidden />
          วันหยุด
        </span>
      );
  }
}

function Strip({ person }: { person: TeamPerson }) {
  return (
    <ol className="flex items-center gap-1.5" aria-label="5 วันทำการล่าสุด" data-testid="day-strip">
      {person.strip.map((s) => (
        <li
          key={s.day}
          title={`${formatThaiWeekdayDate(s.day)} · ${MARK_STYLE[s.status].label}`}
          data-status={s.status}
          className={cn("size-3 rounded-full", MARK_STYLE[s.status].dot)}
        >
          <span className="sr-only">
            {formatThaiWeekdayDate(s.day)} {MARK_STYLE[s.status].label}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * FR-33 / BR-61, 62: who has recorded work on a day, and whose tasks have not moved.
 * Unit heads see their unit, admins everyone (optionally one unit). RLS decides who.
 */
export default async function TeamPage({ searchParams }: PageProps<"/team">) {
  const profile = await requireProfile();
  if (!managesOthers(profile.role)) redirect(ROUTES.home);
  const isAdmin = profile.role === "admin";
  const params = await searchParams;
  const today = bangkokDate(new Date());
  const date = parseDayParam(params.date) || today;

  const supabase = await createClient();
  const [unitsRes, settingsRes] = await Promise.all([
    isAdmin ? supabase.from("units").select("id, name").order("sort_order") : Promise.resolve(null),
    supabase.from("app_settings").select("fiscal_start_month").maybeSingle(),
  ]);
  const units = unitsRes?.data ?? null;
  const fiscalStartMonth = settingsRes.data?.fiscal_start_month ?? 10;
  const unitId = isAdmin && typeof params.unit === "string" && units?.some((u) => u.id === params.unit) ? params.unit : "";

  const team = await loadTeamDay(date, unitId || null);
  const counts = summarizeTeam(team.people);
  const hrefFor = (day: string) => {
    const query = new URLSearchParams({ date: day });
    if (unitId) query.set("unit", unitId);
    return `${ROUTES.team}?${query}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <UsersRoundIcon className="size-6 text-primary" aria-hidden />
            ทีมวันนี้
          </h1>
          <p className="text-sm text-muted-foreground">
            {isAdmin ? "การบันทึกงานของทุกคน" : `การบันทึกงานของคนใน${profile.unitName ?? "งานของคุณ"}`} ·{" "}
            <span data-testid="team-date">{formatThaiWeekdayDate(date)}</span>
            {team.holiday && ` · ${team.holiday}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <TeamFilters date={date} unitId={unitId} units={units} />
          {/* BR-64: heads manage their unit's title presets. */}
          <Link
            href={ROUTES.adminTaskTitles}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm text-primary hover:bg-muted"
          >
            <ListChecksIcon className="size-4" aria-hidden />
            หัวข้องาน
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Link href={hrefFor(shiftDay(date, -1))} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm hover:bg-muted">
          <ChevronLeftIcon className="size-4" aria-hidden />
          วันก่อนหน้า
        </Link>
        {date !== today && (
          <Link href={hrefFor(today)} className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-primary hover:bg-muted">
            วันนี้
          </Link>
        )}
        {date < today && (
          <Link href={hrefFor(shiftDay(date, 1))} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-sm hover:bg-muted">
            วันถัดไป
            <ChevronRightIcon className="size-4" aria-hidden />
          </Link>
        )}
        <p className="ml-auto text-sm text-muted-foreground" data-testid="team-summary" role="status">
          บันทึกแล้ว <span className="font-semibold text-foreground tabular-nums">{counts.done}</span> · ยังไม่บันทึก{" "}
          <span className="font-semibold text-amber-700 tabular-nums dark:text-amber-300">{counts.missing}</span> · ลา{" "}
          <span className="font-semibold text-foreground tabular-nums">{counts.leave}</span>
          {!team.workday && " · วันหยุด ไม่นับว่าขาด"}
        </p>
      </div>

      {team.people.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">ยังไม่มีบุคลากรในงานนี้</p>
      ) : (
        <Card>
          <CardContent className="overflow-x-auto">
            <Table data-testid="team-table">
              <TableHeader>
                <TableRow>
                  <TableHead>ชื่อ-นามสกุล</TableHead>
                  <TableHead>วันที่เลือก</TableHead>
                  <TableHead>5 วันทำการ</TableHead>
                  <TableHead>
                    ค้างไม่ขยับ
                    <span className="block text-xs font-normal text-muted-foreground">
                      กำลังทำ ≥ {team.staleDays.inProgress} / รอตรวจ ≥ {team.staleDays.review} วันทำการ
                    </span>
                  </TableHead>
                  <TableHead />
                  <TableHead className="text-right">สร้าง</TableHead>
                  <TableHead className="text-right">ย้าย</TableHead>
                  <TableHead className="text-right">เสร็จ</TableHead>
                  <TableHead className="text-right">แก้ไข</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {team.people.map((p) => (
                  <TableRow key={p.id} data-person={p.displayName} data-status={p.status}>
                    <TableCell>
                      <div className="font-medium">{p.displayName}</div>
                      {p.unitName && <div className="text-xs text-muted-foreground">{p.unitName}</div>}
                    </TableCell>
                    <TableCell>
                      <DayStatus person={p} />
                    </TableCell>
                    <TableCell>
                      <Strip person={p} />
                    </TableCell>
                    <TableCell className="max-w-64" data-testid="stale-cell">
                      {p.stale.length === 0 ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <ul className="flex flex-col gap-0.5 text-xs">
                          {p.stale.map((t) => (
                            <li key={t.id} className="truncate" title={t.title}>
                              <span className="font-medium text-amber-700 dark:text-amber-300">{t.idleDays} วัน</span>{" "}
                              {STATUS_LABEL[t.status]} · {t.title}
                            </li>
                          ))}
                        </ul>
                      )}
                    </TableCell>
                    <TableCell>
                      <Link
                        href={boardHref({
                          user: p.id === profile.id ? undefined : p.username,
                          // The board shows one year: open the one this day belongs to (BR-31).
                          year: boardYearOfDay(date, { yearType: p.yearType, fiscalStartMonth }),
                          date,
                        })}
                        className="inline-flex items-center gap-1 text-sm whitespace-nowrap text-primary underline-offset-4 hover:underline"
                        aria-label={`ดูบอร์ดของ ${p.displayName}`}
                      >
                        <KanbanIcon className="size-4" aria-hidden />
                        ดูบอร์ด
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{p.created}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.moved}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.completed}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.edits}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <p className="text-xs text-muted-foreground">
        บันทึกแล้ว = เจ้าของบอร์ดสร้าง ย้าย หรือแก้ไขงานของตัวเองในวันนั้น (หัวหน้าหรือผู้ดูแลแก้แทนไม่นับ) ·
        ไม่นับเสาร์-อาทิตย์ วันหยุดราชการ และวันลา · กด &quot;ดูบอร์ด&quot; เพื่อดูงานที่ขยับในวันนั้น
      </p>
    </div>
  );
}
