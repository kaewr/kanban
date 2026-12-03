// BR-45: admin downloads everyone's work and the settings as one JSON file.
import { apiError, requireAdminApi } from "@/lib/admin/api";
import { BACKUP_FORMAT, BACKUP_VERSION, backupFileName } from "@/lib/backup/format";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAll } from "@/lib/supabase/fetch-all";

export async function GET() {
  const { response } = await requireAdminApi();
  if (response) return response;

  const supabase = createAdminClient();
  // Soft-deleted tasks and leaves are included so history and the dashboard stay complete.
  // fetchAll(): each table is read page by page (the API returns at most 1000 rows per request);
  // the primary key is the last sort key so pages never overlap or skip rows.
  const [profiles, categories, tasks, history, leaves, holidays, presets, reviews, settings] = await Promise.all([
    fetchAll((from, to) =>
      supabase
        .from("profiles")
        .select("id, username, display_name, role, unit_id, position, year_type, is_active, created_at")
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      supabase.from("categories").select("id, name, sort_order, is_active").order("sort_order").order("id").range(from, to),
    ),
    fetchAll((from, to) => supabase.from("tasks").select("*").order("created_at").order("id").range(from, to)),
    fetchAll((from, to) =>
      supabase
        .from("task_history")
        .select("task_id, from_status, to_status, changed_by, changed_at")
        .order("changed_at")
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) => supabase.from("leaves").select("*").order("start_date").order("id").range(from, to)),
    fetchAll((from, to) =>
      supabase.from("holidays").select("holiday_date, name, created_at").order("holiday_date").range(from, to),
    ),
    // BR-63: id + unit so tasks.title_preset_id can be restored (mapped by name and unit).
    fetchAll((from, to) =>
      supabase
        .from("task_title_presets")
        .select("id, name, unit_id, sort_order, created_at")
        .order("sort_order")
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) => supabase.from("task_reviews").select("*").order("requested_at").order("id").range(from, to)),
    supabase.from("app_settings").select("fiscal_start_month").maybeSingle(),
  ]);
  const failed = [profiles, categories, tasks, history, leaves, holidays, presets, reviews, settings].find((r) => r.error);
  if (failed) return apiError(500, "สร้างไฟล์ backup ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");

  const now = new Date();
  const data = {
    profiles: profiles.data,
    categories: categories.data,
    tasks: tasks.data,
    task_history: history.data,
    leaves: leaves.data,
    holidays: holidays.data,
    task_title_presets: presets.data,
    task_reviews: reviews.data,
  };

  // v1.12.0: streamed (Vercel caps a single response at 4.5 MB, streamed ones are exempt) and not
  // indented (about a quarter smaller). The file is the same JSON as before.
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (text: string) => controller.enqueue(encoder.encode(text));
      write(`{"format":${JSON.stringify(BACKUP_FORMAT)},"version":${BACKUP_VERSION},"created_at":${JSON.stringify(now.toISOString())},"data":{`);
      for (const [name, maybeRows] of Object.entries(data)) {
        const rows = maybeRows ?? []; // never null here: a failed read returned 500 above
        write(`${JSON.stringify(name)}:[`);
        for (let i = 0; i < rows.length; i += 500) {
          write((i > 0 ? "," : "") + rows.slice(i, i + 500).map((r) => JSON.stringify(r)).join(","));
        }
        write("],");
      }
      write(`"app_settings":${JSON.stringify(settings.data)}}}`);
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${backupFileName(now)}"`,
      "Cache-Control": "no-store",
    },
  });
}
