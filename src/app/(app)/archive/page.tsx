import { ArchiveIcon, KanbanIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { loadArchive } from "@/lib/board/archive-load";
import { loadBoardOwners } from "@/lib/board/load";
import { yearLabel } from "@/lib/board/year";
import { managesOthers } from "@/lib/roles";
import { boardHref } from "@/lib/routes";
import { ArchiveFilters } from "./archive-filters";
import { ArchiveTable } from "./archive-table";

export const metadata = { title: "คลังงานเสร็จ | Kanban Board บันทึกงาน" };
// Every page reads the session per request, so it cannot be an instant navigation.
export const instant = false;

export default async function ArchivePage({ searchParams }: PageProps<"/archive">) {
  const profile = await requireProfile();
  const { year, user } = await searchParams;
  const canManage = managesOthers(profile.role);

  // Same rule as the board (FR-11 / FR-21): ?user= only for admins and unit heads, and only
  // for people RLS lets them see; ignored for everyone else.
  const owners = canManage ? await loadBoardOwners() : [];
  let owner = { id: profile.id, username: profile.username, displayName: profile.displayName };
  if (canManage && typeof user === "string" && user !== profile.username) {
    const found = owners.find((o) => o.username === user);
    if (!found) notFound();
    owner = found;
  }
  const isForeign = owner.id !== profile.id;

  const data = await loadArchive(owner.id, year);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <ArchiveIcon className="size-6 text-primary" aria-hidden />
            คลังงานเสร็จ
          </h1>
          <p className="text-sm text-muted-foreground">
            {isForeign ? `ของ ${owner.displayName} · ` : ""}งานที่เสร็จเกิน 7 วันของ{yearLabel(data.year, data.yearType)} ·
            งานที่เสร็จใน 7 วันล่าสุดอยู่บนบอร์ด
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ArchiveFilters
            year={data.year}
            years={data.years.map((y) => ({ value: y, label: yearLabel(y, data.yearType) }))}
            owner={owner.username}
            viewer={profile.username}
            owners={canManage ? owners.map((o) => ({ username: o.username, name: o.displayName })) : null}
          />
          <Link
            href={boardHref({ user: isForeign ? owner.username : undefined, year: data.year })}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border bg-card px-3 text-sm hover:bg-muted"
          >
            <KanbanIcon className="size-4" aria-hidden />
            กลับไปบอร์ด
          </Link>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        ต้องการแก้ไขงานในคลัง: ค้นหาชื่องานในช่องค้นหาบนบอร์ด งานในคลังจะแสดงในคอลัมน์ &ldquo;เสร็จแล้ว&rdquo;
      </p>
      <ArchiveTable key={`${owner.id}:${data.year}`} tasks={data.tasks} />
    </div>
  );
}
