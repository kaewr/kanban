import { BellIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { requireProfile } from "@/lib/auth";
import { toItems } from "@/lib/notifications/items";
import { notificationHref, notificationText } from "@/lib/reviews";
import { ROUTES } from "@/lib/routes";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { MarkShownRead } from "./mark-shown-read";

export const metadata = { title: "การแจ้งเตือน | Kanban Board บันทึกงาน" };
// Every page reads the session per request, so it cannot be an instant navigation.
export const instant = false;

const PAGE_SIZE = 30;

const when = (iso: string) =>
  new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" }).format(
    new Date(iso),
  );

const pageHref = (page: number) => (page > 1 ? `${ROUTES.notifications}?page=${page}` : ROUTES.notifications);

/** FR-39 / BR-73: every notification of the signed-in person, newest first, 30 per page. */
export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  const profile = await requireProfile();
  const params = await searchParams;
  const requested = Number(typeof params.page === "string" ? params.page : "1");
  const page = Number.isInteger(requested) && requested >= 1 ? requested : 1;

  const supabase = await createClient();
  const from = (page - 1) * PAGE_SIZE;
  const { data, count, error } = await supabase
    .from("notifications")
    .select("id, kind, actor_id, task_title, message, created_at, read_at", { count: "exact" })
    .eq("user_id", profile.id) // RLS limits it too
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, from + PAGE_SIZE - 1);
  if (error) throw new Error("โหลดการแจ้งเตือนไม่สำเร็จ");

  const items = await toItems(data);
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const unreadShown = items.filter((n) => !n.read).map((n) => n.id);

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <BellIcon className="size-6 text-primary" aria-hidden />
            การแจ้งเตือน
          </h1>
          <p className="text-sm text-muted-foreground" data-testid="notifications-total">
            ทั้งหมด {total} รายการ · เปิดหน้านี้ = อ่านรายการในหน้านี้แล้ว
          </p>
        </div>
        <MarkShownRead ids={unreadShown} />
      </div>

      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">ยังไม่มีการแจ้งเตือน</p>
      ) : (
        <ol className="flex flex-col divide-y rounded-xl border bg-card" data-testid="notifications-list">
          {items.map((n) => (
            <li key={n.id} data-testid="notifications-row" data-read={n.read ? "true" : "false"}>
              <Link href={notificationHref(n.kind)} className="flex items-start gap-3 px-4 py-3 hover:bg-muted/50">
                <span
                  aria-hidden
                  className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-primary")}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-sm">
                  <span className={cn(!n.read && "font-semibold")}>
                    {notificationText(n.kind, n.actor)}
                    {!n.read && <span className="sr-only"> (ยังไม่อ่าน)</span>}
                  </span>
                  <span className="truncate text-muted-foreground">{n.taskTitle}</span>
                  {n.message && <span className="text-xs whitespace-pre-line">&ldquo;{n.message}&rdquo;</span>}
                  <span className="text-xs text-muted-foreground tabular-nums">{when(n.createdAt)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}

      {pages > 1 && (
        <nav className="flex items-center justify-between text-sm" aria-label="หน้าของการแจ้งเตือน">
          {page > 1 ? (
            <Link href={pageHref(page - 1)} className="inline-flex items-center gap-1 text-primary hover:underline">
              <ChevronLeftIcon className="size-4" aria-hidden />
              ใหม่กว่า
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground tabular-nums" data-testid="notifications-page">
            หน้า {page} / {pages}
          </span>
          {page < pages ? (
            <Link href={pageHref(page + 1)} className="inline-flex items-center gap-1 text-primary hover:underline">
              เก่ากว่า
              <ChevronRightIcon className="size-4" aria-hidden />
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
