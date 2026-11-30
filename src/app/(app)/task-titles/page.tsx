import { ChevronLeftIcon, ListChecksIcon } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { TitlePreset } from "@/lib/admin/task-titles";
import { requireProfile } from "@/lib/auth";
import { managesOthers } from "@/lib/roles";
import { ROUTES } from "@/lib/routes";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { PresetManager, type PresetRow, type Scope } from "./preset-manager";

export const metadata = { title: "หัวข้องาน | Kanban Board บันทึกงาน" };
// Every page reads the session per request, so it cannot be an instant navigation.
export const instant = false;

/**
 * BR-51 / BR-63 / BR-64: shared presets (admins) and per-unit presets (that unit's head, or
 * admins). Admins see every unit; a head sees their unit and the shared list (read only).
 */
export default async function TaskTitlesPage() {
  const profile = await requireProfile();
  if (!managesOthers(profile.role)) redirect(ROUTES.home);
  const isAdmin = profile.role === "admin";

  const supabase = await createClient();
  const [presetsRes, unitsRes] = await Promise.all([
    supabase.from("task_title_presets").select("id, name, unit_id, sort_order").order("sort_order").order("name"),
    supabase.from("units").select("id, name").order("sort_order"),
  ]);
  if (presetsRes.error || unitsRes.error) throw new Error("โหลดหัวข้องานไม่สำเร็จ");
  const presets: TitlePreset[] = presetsRes.data.map((p) => ({
    id: p.id,
    name: p.name,
    unitId: p.unit_id,
    sortOrder: p.sort_order,
  }));

  // How many tasks use each preset (all boards, so a head also sees shared usage).
  // Counts only, through the service role on the server; no task data leaves here.
  const admin = createAdminClient();
  const counts = await Promise.all(
    presets.map(async (p) => {
      const { count } = await admin
        .from("tasks")
        .select("id", { count: "exact", head: true })
        .eq("title_preset_id", p.id)
        .eq("is_deleted", false);
      return [p.id, count ?? 0] as const;
    }),
  );
  const usage = new Map(counts);
  const unitName = new Map(unitsRes.data.map((u) => [u.id, u.name]));
  const rows: PresetRow[] = presets.map((p) => ({ ...p, usage: usage.get(p.id) ?? 0 }));

  const scopes: Scope[] = [
    { unitId: null, label: "หัวข้อกลาง (ทุกงาน)", editable: isAdmin },
    ...unitsRes.data
      .filter((u) => isAdmin || u.id === profile.unitId)
      .map((u) => ({ unitId: u.id, label: `หัวข้อของ${u.name}`, editable: isAdmin || profile.role === "head" })),
  ];
  // A head's own unit first.
  if (!isAdmin) scopes.reverse();

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Link
          href={isAdmin ? ROUTES.admin : ROUTES.team}
          className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-primary"
        >
          <ChevronLeftIcon className="size-4" aria-hidden />
          {isAdmin ? "Admin" : "ทีมวันนี้"}
        </Link>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <ListChecksIcon className="size-6 text-primary" aria-hidden />
          หัวข้องาน
        </h1>
        <p className="text-sm text-muted-foreground">
          ประเภทของงานที่ผู้ใช้เลือกตอนเพิ่มงาน ใช้กรองบอร์ดและสรุปผล ·
          ผู้ใช้เห็นหัวข้อของงานตัวเองและหัวข้อกลาง · เปลี่ยนชื่อแล้วงานเดิมเปลี่ยนตาม · ลบแล้วงานที่ใช้อยู่เป็น
          &ldquo;ไม่ระบุ&rdquo;
        </p>
      </div>
      <PresetManager
        presets={rows}
        scopes={scopes}
        unitNames={Object.fromEntries(unitName)}
        showDuplicates={isAdmin}
      />
    </div>
  );
}
