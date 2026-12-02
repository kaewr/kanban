// RLS test against the local Supabase stack (npm run db:start).
// Creates temporary users rls_test_a, rls_test_b (user) and rls_test_admin (admin),
// signs in as each with the publishable key, checks access rules, then cleans up.
// Requires the real admin to exist first (npm run db:create-admin) because of BR-27.
//
// Usage: npm run db:test-rls
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { assertLocalSupabase } from "./require-local.mts";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing env ${name} (check .env.local)`);
    process.exit(1);
  }
  return value;
}

const url = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
assertLocalSupabase(url);
const publishableKey = requireEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
const serviceRoleKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");

const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(url, serviceRoleKey, clientOptions);

const TEST_PREFIX = "rls_test_";
const YEAR = 2569;

type TestUser = { id: string; username: string; client: SupabaseClient };

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail?: string): void {
  if (ok) {
    passed++;
    console.log(`  ✅ ${name}`);
  } else {
    failed++;
    console.log(`  ❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function must<T>(result: { data: T | null; error: { message: string } | null }, what: string): NonNullable<T> {
  if (result.error || result.data === null) {
    throw new Error(`${what}: ${result.error?.message ?? "no data"}`);
  }
  return result.data as NonNullable<T>;
}

async function cleanup(): Promise<void> {
  const { data: profiles } = await service
    .from("profiles")
    .select("id")
    .like("username", `${TEST_PREFIX}%`);
  const ids = (profiles ?? []).map((p: { id: string }) => p.id);

  if (ids.length > 0) {
    const { data: tasks } = await service.from("tasks").select("id").in("owner_id", ids);
    const taskIds = (tasks ?? []).map((t: { id: string }) => t.id);
    await service.from("leaves").delete().in("owner_id", ids);
    await service.from("leaves").delete().in("created_by", ids);
    await service.from("notifications").delete().in("user_id", ids);
    await service.from("task_reviews").delete().in("owner_id", ids);
    await service.from("holidays").delete().eq("name", "rls_test");
    await service.from("task_title_presets").delete().ilike("name", "rls_test%");
    await service.from("task_history").delete().in("changed_by", ids);
    if (taskIds.length > 0) {
      await service.from("task_history").delete().in("task_id", taskIds);
      await service.from("tasks").delete().in("id", taskIds);
    }
  }

  // Also catch auth users whose profile insert failed in an earlier run.
  const { data: list } = await service.auth.admin.listUsers({ perPage: 1000 });
  for (const user of list?.users ?? []) {
    if (user.email?.startsWith(TEST_PREFIX)) {
      // Demote first so deleting never trips BR-27.
      await service.from("profiles").update({ role: "user" }).eq("id", user.id);
      await service.auth.admin.deleteUser(user.id);
    }
  }
}

async function createTestUser(
  suffix: string,
  role: "user" | "head" | "admin",
  unitId: string | null = null,
): Promise<TestUser> {
  const username = `${TEST_PREFIX}${suffix}`;
  const password = randomUUID();
  const created = await service.auth.admin.createUser({
    email: `${username}@kanban.local`,
    password,
    email_confirm: true,
  });
  if (created.error) throw new Error(`createUser ${username}: ${created.error.message}`);
  const id = created.data.user.id;

  const inserted = await service.from("profiles").insert({
    id,
    username,
    display_name: username,
    role,
    unit_id: unitId,
    must_change_password: false,
  });
  if (inserted.error) throw new Error(`insert profile ${username}: ${inserted.error.message}`);

  const client = createClient(url, publishableKey, clientOptions);
  const signIn = await client.auth.signInWithPassword({
    email: `${username}@kanban.local`,
    password,
  });
  if (signIn.error) throw new Error(`signIn ${username}: ${signIn.error.message}`);

  return { id, username, client };
}

async function insertTaskAsService(ownerId: string, categoryId: string, title: string): Promise<string> {
  const row = must(
    await service
      .from("tasks")
      .insert({ owner_id: ownerId, title, status: "short_term", category_id: categoryId, year: YEAR })
      .select("id")
      .single(),
    `insert task ${title}`,
  );
  return (row as { id: string }).id;
}

async function main(): Promise<void> {
  console.log("Cleaning up leftovers from previous runs...");
  await cleanup();

  const realAdmins = must(
    await service
      .from("profiles")
      .select("id")
      .eq("role", "admin")
      .eq("is_active", true)
      .not("username", "like", `${TEST_PREFIX}%`),
    "check real admin",
  );
  if ((realAdmins as unknown[]).length === 0) {
    throw new Error("No active admin found. Run `npm run db:create-admin` first.");
  }

  const category = must(
    await service.from("categories").select("id").order("sort_order").limit(1).single(),
    "load category",
  ) as { id: string };

  console.log("Creating test users...");
  const a = await createTestUser("a", "user");
  const b = await createTestUser("b", "user");
  const admin = await createTestUser("admin", "admin");

  const taskA = await insertTaskAsService(a.id, category.id, "งานของ A");
  const taskB = await insertTaskAsService(b.id, category.id, "งานของ B");
  must(
    await service.from("task_history").insert({ task_id: taskB, to_status: "short_term", changed_by: b.id }).select("id"),
    "seed history B",
  );

  // ------------------------------------------------------------------ user A
  console.log("\nUser A (active user)");
  {
    const c = a.client;

    const tasks = await c.from("tasks").select("id, owner_id");
    const rows = (tasks.data ?? []) as { id: string; owner_id: string }[];
    check("A sees own task", rows.some((t) => t.id === taskA));
    check("A cannot see B's task", !rows.some((t) => t.owner_id === b.id), tasks.error?.message);

    const updB = await c.from("tasks").update({ title: "hacked" }).eq("id", taskB).select("id");
    const afterB = must(await service.from("tasks").select("title").eq("id", taskB).single(), "reload B") as { title: string };
    check("A cannot update B's task", (updB.data ?? []).length === 0 && afterB.title === "งานของ B");

    const insForB = await c
      .from("tasks")
      .insert({ owner_id: b.id, title: "spoof", status: "short_term", category_id: category.id, year: YEAR });
    check("A cannot create a task owned by B", insForB.error !== null);

    const insOwn = await c
      .from("tasks")
      .insert({ owner_id: a.id, title: "งานใหม่ A", status: "in_progress", category_id: category.id, year: YEAR })
      .select("id");
    check("A can create own task", insOwn.error === null && (insOwn.data ?? []).length === 1, insOwn.error?.message);

    const updOwn = await c.from("tasks").update({ title: "งานของ A (แก้)" }).eq("id", taskA).select("id");
    check("A can update own task", (updOwn.data ?? []).length === 1, updOwn.error?.message);

    const moveToB = await c.from("tasks").update({ owner_id: b.id }).eq("id", taskA).select("id");
    check("A cannot hand own task to B", moveToB.error !== null || (moveToB.data ?? []).length === 0);

    await c.from("tasks").delete().eq("id", taskA);
    const stillThere = await service.from("tasks").select("id").eq("id", taskA);
    check("A cannot hard-delete own task (soft delete only)", (stillThere.data ?? []).length === 1);

    const profiles = await c.from("profiles").select("id");
    const pRows = (profiles.data ?? []) as { id: string }[];
    check("A reads only own profile", pRows.length === 1 && pRows[0]?.id === a.id, profiles.error?.message);

    const roleUpd = await c.from("profiles").update({ role: "admin" }).eq("id", a.id).select("id");
    const roleNow = must(await service.from("profiles").select("role").eq("id", a.id).single(), "reload A role") as { role: string };
    check("A cannot change own role", (roleUpd.error !== null || (roleUpd.data ?? []).length === 0) && roleNow.role === "user");

    const flagUpd = await c.from("profiles").update({ must_change_password: false, is_active: true }).eq("id", a.id).select("id");
    check("A cannot update own profile at all", flagUpd.error !== null || (flagUpd.data ?? []).length === 0);

    const histB = await c.from("task_history").select("id").eq("task_id", taskB);
    check("A cannot read B's task history", (histB.data ?? []).length === 0);

    const histInsB = await c.from("task_history").insert({ task_id: taskB, to_status: "done", changed_by: a.id });
    check("A cannot write history for B's task", histInsB.error !== null);

    const histSpoof = await c.from("task_history").insert({ task_id: taskA, to_status: "in_progress", changed_by: b.id });
    check("A cannot write history as someone else", histSpoof.error !== null);

    const histOwn = await c.from("task_history").insert({ task_id: taskA, to_status: "in_progress", changed_by: a.id });
    check("A can write history for own task", histOwn.error === null, histOwn.error?.message);

    const cats = await c.from("categories").select("id");
    check("A can read categories", (cats.data ?? []).length >= 4, cats.error?.message);

    const catIns = await c.from("categories").insert({ name: "rls_test_category" });
    check("A cannot create categories", catIns.error !== null);

    const settings = await c.from("app_settings").select("fiscal_start_month");
    check("A can read app_settings", (settings.data ?? []).length === 1, settings.error?.message);

    const setUpd = await c.from("app_settings").update({ fiscal_start_month: 1 }).eq("id", true).select("id");
    check("A cannot update app_settings", setUpd.error !== null || (setUpd.data ?? []).length === 0);

    const reorder = await c.rpc("reorder_categories", { p_ids: (cats.data ?? []).map((r) => r.id) });
    check("A cannot reorder categories (FR-18)", reorder.error !== null);

    // BR-46: restore runs only on the server with the service role
    const restore = await c.rpc("admin_restore", { p_backup: { format: "kanban-backup", version: 1, data: {} } });
    check("A cannot call admin_restore", restore.error !== null);

    // BR-47: clearing touches only the caller's own tasks
    const cleared = await c.rpc("clear_my_tasks", { p_year: YEAR });
    const bTask = await service.from("tasks").select("is_deleted").eq("id", taskB).single();
    const aTask = await service.from("tasks").select("is_deleted").eq("id", taskA).single();
    check(
      "clear_my_tasks clears A's tasks only",
      cleared.error === null && (cleared.data ?? 0) >= 1 && aTask.data?.is_deleted === true && bTask.data?.is_deleted === false,
      cleared.error?.message,
    );
    must(await service.from("tasks").update({ is_deleted: false }).eq("owner_id", a.id).select("id"), "undo clear");

    // BR-40..44 leaves
    const ownLeave = await c
      .from("leaves")
      .insert({ owner_id: a.id, created_by: a.id, leave_type: "sick", start_date: "2026-11-23", end_date: "2026-11-24" })
      .select("id");
    check("A can record own leave", (ownLeave.data ?? []).length === 1, ownLeave.error?.message);
    const overlap = await c
      .from("leaves")
      .insert({ owner_id: a.id, created_by: a.id, leave_type: "personal", start_date: "2026-11-24", end_date: "2026-11-25" });
    check("A cannot record an overlapping leave", overlap.error !== null);
    const forB = await c
      .from("leaves")
      .insert({ owner_id: b.id, created_by: a.id, leave_type: "sick", start_date: "2026-11-23", end_date: "2026-11-23" });
    check("A cannot record leave for B", forB.error !== null);
    const spoof = await c
      .from("leaves")
      .insert({ owner_id: a.id, created_by: b.id, leave_type: "sick", start_date: "2026-12-01", end_date: "2026-12-01" });
    check("A cannot record leave as someone else", spoof.error !== null);
    const leaveDel = await c.from("leaves").delete().eq("owner_id", a.id).select("id");
    check("A cannot hard-delete leaves", leaveDel.error !== null || (leaveDel.data ?? []).length === 0);
    const leaveSum = await c.rpc("leave_summary", { p_from: "2026-10-01", p_to: "2027-09-30", p_owner_id: a.id });
    const sumRows = (leaveSum.data ?? []) as { total?: number }[];
    check("leave_summary counts A's working days", leaveSum.error === null && sumRows[0]?.total === 2, leaveSum.error?.message);

    // BR-29 / BR-30 / BR-31
    // FR-16: the dashboard function runs as the caller, so B's tasks are not counted.
    const dash = await c.rpc("dashboard_summary", { p_year: YEAR, p_owner_id: b.id });
    const dashData = dash.data as { totals?: { open?: number }; people?: unknown[] } | null;
    check(
      "A's dashboard does not count B's tasks",
      dash.error === null && dashData?.totals?.open === 0 && (dashData?.people ?? []).length === 0,
      dash.error?.message,
    );

    const units = await c.from("units").select("id");
    check("A can read units", (units.data ?? []).length === 4, units.error?.message);
    const unitIns = await c.from("units").insert({ id: "rls_test", name: "rls_test_unit" });
    check("A cannot create units", unitIns.error !== null);

    // BR-49 holidays: everyone reads, only admins write
    const hol = await c.from("holidays").select("id").limit(1);
    check("A can read holidays", hol.error === null && (hol.data ?? []).length === 1, hol.error?.message);
    const holIns = await c.from("holidays").insert({ holiday_date: "2099-01-02", name: "rls_test" });
    check("A cannot add holidays", holIns.error !== null);
    const holUpd = await c.from("holidays").update({ name: "x" }).eq("id", hol.data?.[0]?.id ?? "").select("id");
    check("A cannot rename holidays", holUpd.error !== null || (holUpd.data ?? []).length === 0);
    const holDel = await c.from("holidays").delete().eq("id", hol.data?.[0]?.id ?? "").select("id");
    check("A cannot delete holidays", holDel.error !== null || (holDel.data ?? []).length === 0);

    // BR-51 task title presets: everyone reads, only admins write
    const pre = await c.from("task_title_presets").select("id").limit(1);
    check("A can read task title presets", pre.error === null && (pre.data ?? []).length === 1, pre.error?.message);
    const preIns = await c.from("task_title_presets").insert({ name: "rls_test" });
    check("A cannot add task title presets", preIns.error !== null);
    const preUpd = await c.from("task_title_presets").update({ name: "x" }).eq("id", pre.data?.[0]?.id ?? "").select("id");
    check("A cannot rename task title presets", preUpd.error !== null || (preUpd.data ?? []).length === 0);
    const preDel = await c.from("task_title_presets").delete().eq("id", pre.data?.[0]?.id ?? "").select("id");
    check("A cannot delete task title presets", preDel.error !== null || (preDel.data ?? []).length === 0);
    const posUpd = await c.from("profiles").update({ position: "หัวหน้า" }).eq("id", a.id).select("id");
    check("A cannot change own position", posUpd.error !== null || (posUpd.data ?? []).length === 0);
    const yearUpd = await c.from("profiles").update({ year_type: "calendar" }).eq("id", a.id).select("id");
    check("A cannot update own profile directly (server action only)", yearUpd.error !== null || (yearUpd.data ?? []).length === 0);
  }

  // ------------------------------------------------------------------ admin
  console.log("\nAdmin");
  {
    const c = admin.client;

    const tasks = await c.from("tasks").select("id").in("id", [taskA, taskB]);
    check("admin reads A's and B's tasks", (tasks.data ?? []).length === 2, tasks.error?.message);

    const upd = await c.from("tasks").update({ priority: 1 }).eq("id", taskB).select("id");
    check("admin can update B's task", (upd.data ?? []).length === 1, upd.error?.message);

    const hist = await c.from("task_history").insert({ task_id: taskB, from_status: "short_term", to_status: "in_progress", changed_by: admin.id });
    check("admin can write history on B's task as admin", hist.error === null, hist.error?.message);

    const histRead = await c.from("task_history").select("id").eq("task_id", taskB);
    check("admin reads B's task history", (histRead.data ?? []).length >= 2, histRead.error?.message);

    const profiles = await c.from("profiles").select("id").in("id", [a.id, b.id, admin.id]);
    check("admin reads all profiles", (profiles.data ?? []).length === 3, profiles.error?.message);

    const adminLeave = await c
      .from("leaves")
      .insert({ owner_id: b.id, created_by: admin.id, leave_type: "official", start_date: "2026-11-23", end_date: "2026-11-23" })
      .select("id");
    check("admin can record leave for B", (adminLeave.data ?? []).length === 1, adminLeave.error?.message);
    const readA = await c.from("leaves").select("id").eq("owner_id", a.id);
    check("admin reads A's leaves", (readA.data ?? []).length === 1, readA.error?.message);

    const catUpd = await c.from("categories").update({ sort_order: 1 }).eq("id", category.id).select("id");
    check("admin can update categories", (catUpd.data ?? []).length === 1, catUpd.error?.message);

    const setUpd = await c.from("app_settings").update({ fiscal_start_month: 10 }).eq("id", true).select("id");
    check("admin can update app_settings", (setUpd.data ?? []).length === 1, setUpd.error?.message);

    const holAdd = await c.from("holidays").insert({ holiday_date: "2099-01-02", name: "rls_test" }).select("id");
    check("admin can add holidays", holAdd.error === null && (holAdd.data ?? []).length === 1, holAdd.error?.message);
    const holDup = await c.from("holidays").insert({ holiday_date: "2099-01-02", name: "rls_test 2" });
    check("holidays are unique per date", holDup.error?.code === "23505", holDup.error?.message);
    const holDel = await c.from("holidays").delete().eq("holiday_date", "2099-01-02").select("id");
    check("admin can delete holidays", (holDel.data ?? []).length === 1, holDel.error?.message);

    const preAdd = await c.from("task_title_presets").insert({ name: "rls_test" }).select("id");
    check("admin can add task title presets", preAdd.error === null && (preAdd.data ?? []).length === 1, preAdd.error?.message);
    const preDup = await c.from("task_title_presets").insert({ name: "RLS_TEST" });
    check("task title presets are unique ignoring case", preDup.error?.code === "23505", preDup.error?.message);
    const preDel = await c.from("task_title_presets").delete().eq("name", "rls_test").select("id");
    check("admin can delete task title presets", (preDel.data ?? []).length === 1, preDel.error?.message);

    // FR-18: reorder needs the full list; reversing twice restores the original order.
    const ordered = must(await c.from("categories").select("id").order("sort_order").order("name"), "read order");
    const ids = ordered.map((r) => r.id);
    const partial = await c.rpc("reorder_categories", { p_ids: ids.slice(1) });
    check("admin reorder rejects an incomplete list", partial.error !== null);
    const reversed = await c.rpc("reorder_categories", { p_ids: [...ids].reverse() });
    const after = must(await c.from("categories").select("id").order("sort_order"), "read order");
    check(
      "admin can reorder categories",
      reversed.error === null && after[0]?.id === ids[ids.length - 1],
      reversed.error?.message,
    );
    const restore = await c.rpc("reorder_categories", { p_ids: ids });
    if (restore.error) throw new Error(`restore order: ${restore.error.message}`);
  }

  // ------------------------------------------------------------------ BR-59
  console.log("\nAdmin on the default password (BR-59)");
  {
    must(await service.from("profiles").update({ must_change_password: true }).eq("id", admin.id).select("id"), "flag admin");
    const c = admin.client;
    const others = await c.from("tasks").select("id").in("id", [taskA, taskB]);
    check("admin on default password cannot read others' tasks", (others.data ?? []).length === 0, others.error?.message);
    const profiles = await c.from("profiles").select("id");
    check("admin on default password reads only own profile", (profiles.data ?? []).length === 1);
    const cat = await c.from("categories").update({ sort_order: 1 }).eq("id", category.id).select("id");
    check("admin on default password cannot edit categories", cat.error !== null || (cat.data ?? []).length === 0);
    must(await service.from("profiles").update({ must_change_password: false }).eq("id", admin.id).select("id"), "unflag admin");
    const back = await c.from("tasks").select("id").in("id", [taskA, taskB]);
    check("admin rights return after the password change", (back.data ?? []).length === 2, back.error?.message);
  }

  // ------------------------------------------------------------------ BR-53..56 reviews
  console.log("\nReview tags (A asks B to review)");
  {
    const row = must(await service.from("tasks").select("*").eq("id", taskA).single(), "read task A") as {
      version: number; title: string; category_id: string; priority: number; position: number;
    };
    const saveAs = (client: typeof a.client, reviewerId: string | null, version: number) =>
      client.rpc("save_board_changes", {
        p_changes: {
          tasks: [{
            op: "update", id: taskA, version, owner_id: a.id, title: row.title, description: null,
            status: "review", category_id: row.category_id, priority: row.priority, year: YEAR,
            due_date: null, progress: null, position: row.position,
            started_at: new Date().toISOString(), completed_at: null, reviewer_id: reviewerId,
            moves: [{ from: "short_term", to: "review", moved_at: new Date().toISOString() }],
          }],
        },
      });

    const self = await saveAs(a.client, a.id, row.version);
    check("owner cannot tag themselves", self.error !== null);

    const tagged = await saveAs(a.client, b.id, row.version);
    check("owner saves the task into review with B as reviewer", tagged.error === null, tagged.error?.message);
    const open = must(
      await service.from("task_reviews").select("id, status, reviewer_id").eq("task_id", taskA).eq("status", "open"),
      "read open review",
    ) as { id: string }[];
    check("one open review request is created", open.length === 1);
    const reviewId = open[0]?.id ?? "";

    const bNotes = await b.client.from("notifications").select("id, kind, user_id");
    check(
      "B is notified (review_requested)",
      (bNotes.data ?? []).some((n) => n.kind === "review_requested"),
      bNotes.error?.message,
    );
    const aSeesB = await a.client.from("notifications").select("id").eq("user_id", b.id);
    check("A cannot read B's notifications", (aSeesB.data ?? []).length === 0);
    const noteId = bNotes.data?.[0]?.id ?? 0;
    const markRead = await b.client.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", noteId).select("id");
    check("B can mark own notification read", (markRead.data ?? []).length === 1, markRead.error?.message);
    const forge = await b.client.from("notifications").update({ kind: "review_approved" }).eq("id", noteId).select("id");
    check("B cannot change other notification fields", forge.error !== null || (forge.data ?? []).length === 0);
    const noInsert = await b.client.from("notifications").insert({ user_id: a.id, kind: "review_approved", task_title: "x" });
    check("users cannot create notifications directly", noInsert.error !== null);

    const bReads = await b.client.from("tasks").select("id").eq("id", taskA);
    check("reviewer B can read the tagged task", (bReads.data ?? []).length === 1, bReads.error?.message);
    const bOther = await b.client.from("tasks").select("id").eq("owner_id", a.id);
    check("reviewer B sees only the tagged task of A", (bOther.data ?? []).length === 1);
    const bUpd = await b.client.from("tasks").update({ title: "แก้โดยผู้ตรวจ" }).eq("id", taskA).select("id");
    check("reviewer B cannot edit the task directly", (bUpd.data ?? []).length === 0);
    const bReq = await b.client.from("task_reviews").insert({ task_id: taskA, owner_id: a.id, reviewer_id: b.id, requested_by: b.id });
    check("B cannot create review requests for A's task", bReq.error !== null);

    // v1.4.0: the owner can no longer write a decision or a comment in the reviewer's name.
    const forgeDecision = await a.client.from("task_reviews")
      .update({ status: "approved", decided_by: b.id, decided_at: new Date().toISOString() })
      .eq("id", reviewId).select("id");
    check("owner cannot mark their own request approved", forgeDecision.error !== null || (forgeDecision.data ?? []).length === 0);
    const forgeComment = await a.client.from("task_reviews").update({ comment: "ผ่าน (ปลอม)" }).eq("id", reviewId).select("id");
    check("owner cannot write the reviewer's comment", forgeComment.error !== null || (forgeComment.data ?? []).length === 0);
    const forgeInsert = await a.client.from("task_reviews").insert({
      task_id: taskA, owner_id: a.id, reviewer_id: b.id, requested_by: a.id, status: "open", comment: "ปลอม",
    });
    check("a new request cannot carry a comment", forgeInsert.error !== null);
    const stillOpen = must(await service.from("task_reviews").select("status, comment").eq("id", reviewId).single(), "read review") as {
      status: string; comment: string | null;
    };
    check("the request is untouched", stillOpen.status === "open" && stillOpen.comment === null);

    const ownerDecide = await a.client.rpc("review_decide", { p_review_id: reviewId, p_action: "approve" });
    check("the owner cannot approve their own request", ownerDecide.error !== null);
    const adminDecide = await admin.client.rpc("review_decide", { p_review_id: reviewId, p_action: "approve" });
    check("an admin who is not the reviewer cannot decide", adminDecide.error !== null);

    const comment = await b.client.rpc("review_decide", { p_review_id: reviewId, p_action: "comment", p_comment: "ขอแก้หน้า 2" });
    check("reviewer can comment", comment.error === null, comment.error?.message);
    const aNotes = await a.client.from("notifications").select("kind");
    check("owner is notified of the comment", (aNotes.data ?? []).some((n) => n.kind === "review_commented"));

    const approve = await b.client.rpc("review_decide", { p_review_id: reviewId, p_action: "approve" });
    check("reviewer can approve", approve.error === null, approve.error?.message);
    const after = must(await service.from("tasks").select("status, reviewer_id, completed_at").eq("id", taskA).single(), "read task") as {
      status: string; reviewer_id: string | null; completed_at: string | null;
    };
    check("approve moves the task to done", after.status === "done" && after.reviewer_id === null && after.completed_at !== null);
    const hist = await service.from("task_history").select("changed_by").eq("task_id", taskA).eq("to_status", "done");
    check("history records the reviewer as the mover", (hist.data ?? []).some((h) => h.changed_by === b.id));
    const again = await b.client.rpc("review_decide", { p_review_id: reviewId, p_action: "return" });
    check("a closed request cannot be decided again", again.error !== null);
    const aApproved = await a.client.from("notifications").select("kind");
    check("owner is notified of the approval", (aApproved.data ?? []).some((n) => n.kind === "review_approved"));
    const bStill = await b.client.from("tasks").select("id").eq("id", taskA);
    check("reviewer can still read a task they reviewed", (bStill.data ?? []).length === 1);
  }

  // ------------------------------------------------------------------ BR-57 duration
  console.log("\nDuration minutes (BR-57)");
  {
    const id = randomUUID();
    // Recent dates: work finished before the last 7 days is locked in the archive (BR-74).
    const recentStart = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const recentDone = new Date(Date.now() - 3_600_000).toISOString();
    const item = (op: "create" | "update", status: string, duration: number | null, version = 1) => ({
      op, id, version, owner_id: a.id, title: "งานเสร็จย้อนหลัง", description: null, status,
      category_id: category.id, priority: 2, year: YEAR, due_date: null, progress: null, position: 1,
      started_at: recentStart, completed_at: status === "done" ? recentDone : null,
      reviewer_id: null, duration_minutes: duration,
      moves: op === "create" ? [{ from: null, to: status, moved_at: new Date().toISOString() }] : [{ from: "done", to: status, moved_at: new Date().toISOString() }],
    });
    const missing = await a.client.rpc("save_board_changes", { p_changes: { tasks: [item("create", "done", null)] } });
    check("creating straight in done needs minutes", missing.error !== null);
    const bad = await a.client.rpc("save_board_changes", { p_changes: { tasks: [item("create", "done", 0)] } });
    check("minutes must be at least 1", bad.error !== null);
    // BR-57 changed 2 Dec 2026: added in another column and dragged to done before saving -> minutes needed too.
    const movedId = randomUUID();
    const moved = await a.client.rpc("save_board_changes", {
      p_changes: {
        tasks: [{
          ...item("create", "done", null), id: movedId,
          moves: [
            { from: null, to: "short_term", moved_at: new Date().toISOString() },
            { from: "short_term", to: "done", moved_at: new Date().toISOString() },
          ],
        }],
      },
    });
    check(
      "a task created elsewhere and moved to done needs minutes too",
      (moved.error?.message ?? "").includes("กรุณากรอกเวลาที่ใช้"),
      moved.error?.message,
    );
    check("the direct-to-done error names the task", (missing.error?.message ?? "").includes("งานเสร็จย้อนหลัง"), missing.error?.message);
    const ok = await a.client.rpc("save_board_changes", { p_changes: { tasks: [item("create", "done", 45)] } });
    const saved = must(await service.from("tasks").select("duration_minutes, version").eq("id", id).single(), "read") as {
      duration_minutes: number | null; version: number;
    };
    check("creating in done with minutes saves them", ok.error === null && saved.duration_minutes === 45, ok.error?.message);
    const out = await a.client.rpc("save_board_changes", { p_changes: { tasks: [item("update", "in_progress", 45, saved.version)] } });
    const after = must(await service.from("tasks").select("duration_minutes").eq("id", id).single(), "read") as {
      duration_minutes: number | null;
    };
    check("leaving done clears the minutes", out.error === null && after.duration_minutes === null, out.error?.message);
  }

  // ------------------------------------------------------------------ FR-37 review tasks
  console.log("\nReview tasks (FR-37)");
  {
    // Internal helpers run only from triggers / review_decide (security definer): not callable.
    const open = await a.client.rpc("review_task_open" as never, {
      p_task_id: randomUUID(), p_reviewer: b.id, p_at: new Date().toISOString(),
    } as never);
    check("users cannot call review_task_open() directly", open.error !== null, open.error?.message);
    const year = await a.client.rpc("board_year_of" as never, { p_owner: b.id, p_at: new Date().toISOString() } as never);
    check("users cannot call board_year_of() directly", year.error !== null, year.error?.message);
  }

  // ------------------------------------------------------------------ inactive
  console.log("\nDeactivated users (session still valid)");
  {
    must(await service.from("profiles").update({ is_active: false }).eq("id", a.id).select("id"), "deactivate A");
    const c = a.client;

    const tasks = await c.from("tasks").select("id");
    check("inactive A reads no tasks", (tasks.data ?? []).length === 0);
    const profiles = await c.from("profiles").select("id");
    check("inactive A reads no profile", (profiles.data ?? []).length === 0);
    const cats = await c.from("categories").select("id");
    check("inactive A reads no categories", (cats.data ?? []).length === 0);
    const settings = await c.from("app_settings").select("id");
    check("inactive A reads no app_settings", (settings.data ?? []).length === 0);
    const holidays = await c.from("holidays").select("id");
    check("inactive A reads no holidays", (holidays.data ?? []).length === 0);
    const presets = await c.from("task_title_presets").select("id");
    check("inactive A reads no task title presets", (presets.data ?? []).length === 0);
    const ins = await c
      .from("tasks")
      .insert({ owner_id: a.id, title: "x", status: "short_term", category_id: category.id, year: YEAR });
    check("inactive A cannot create tasks", ins.error !== null);
    const upd = await c.from("tasks").update({ title: "x" }).eq("id", taskA).select("id");
    check("inactive A cannot update own task", (upd.data ?? []).length === 0);

    must(await service.from("profiles").update({ is_active: false }).eq("id", admin.id).select("id"), "deactivate admin");
    const adminTasks = await admin.client.from("tasks").select("id").in("id", [taskA, taskB]);
    check("inactive admin reads no tasks", (adminTasks.data ?? []).length === 0);
    const adminUpd = await admin.client.from("tasks").update({ priority: 3 }).eq("id", taskB).select("id");
    check("inactive admin cannot update tasks", (adminUpd.data ?? []).length === 0);
  }

  // ------------------------------------------------------------------ FR-21 / BR-60
  console.log("\nUnit head (FR-21, BR-60)");
  {
    const head = await createTestUser("head", "head", "planning");
    const member = await createTestUser("member", "user", "planning");
    const outsider = await createTestUser("outsider", "user", "digital_skills");
    const unitAdmin = await createTestUser("unit_admin", "admin", "planning");
    const c = head.client;

    const taskM = await insertTaskAsService(member.id, category.id, "งานของสมาชิก");
    const taskO = await insertTaskAsService(outsider.id, category.id, "งานของคนนอกงาน");
    const taskAdm = await insertTaskAsService(unitAdmin.id, category.id, "งานของ admin ในงาน");
    must(
      await service.from("leaves").insert([
        { owner_id: member.id, leave_type: "sick", start_date: "2026-01-05", end_date: "2026-01-05", created_by: member.id },
        { owner_id: outsider.id, leave_type: "sick", start_date: "2026-01-05", end_date: "2026-01-05", created_by: outsider.id },
      ]).select("id"),
      "seed leaves",
    );

    const tasks = (await c.from("tasks").select("id")).data ?? [];
    const seen = new Set(tasks.map((t: { id: string }) => t.id));
    check("head sees a unit member's task", seen.has(taskM));
    check("head cannot see a task outside the unit", !seen.has(taskO));
    check("head cannot see an admin's task in the same unit", !seen.has(taskAdm));
    check("head cannot see other users' tasks (A, B)", !seen.has(taskA) && !seen.has(taskB));

    const profiles = new Set(((await c.from("profiles").select("id")).data ?? []).map((p: { id: string }) => p.id));
    check("head reads own and member profiles", profiles.has(head.id) && profiles.has(member.id));
    check("head cannot read profiles outside the unit or of admins", !profiles.has(outsider.id) && !profiles.has(unitAdmin.id));

    const updM = await c.from("tasks").update({ priority: 1 }).eq("id", taskM).select("id");
    check("head can update a member's task", (updM.data ?? []).length === 1, updM.error?.message);
    const updO = await c.from("tasks").update({ priority: 1 }).eq("id", taskO).select("id");
    check("head cannot update a task outside the unit", (updO.data ?? []).length === 0);
    const updAdm = await c.from("tasks").update({ priority: 1 }).eq("id", taskAdm).select("id");
    check("head cannot update an admin's task", (updAdm.data ?? []).length === 0);

    const insM = await c
      .from("tasks")
      .insert({ owner_id: member.id, title: "งานที่หัวหน้าเพิ่ม", status: "short_term", category_id: category.id, year: YEAR })
      .select("id");
    check("head can create a task for a member", insM.error === null && (insM.data ?? []).length === 1, insM.error?.message);
    const insO = await c
      .from("tasks")
      .insert({ owner_id: outsider.id, title: "spoof", status: "short_term", category_id: category.id, year: YEAR });
    check("head cannot create a task outside the unit", insO.error !== null);

    const histOk = await c.from("task_history").insert({ task_id: taskM, to_status: "in_progress", changed_by: head.id });
    check("head can append history to a member's task as themselves", histOk.error === null, histOk.error?.message);
    const histSpoof = await c.from("task_history").insert({ task_id: taskM, to_status: "done", changed_by: member.id });
    check("head cannot write history in the member's name", histSpoof.error !== null);
    const histO = await c.from("task_history").insert({ task_id: taskO, to_status: "done", changed_by: head.id });
    check("head cannot append history outside the unit", histO.error !== null);

    // Saving through the board's function works for a member's task (security invoker).
    const row = must(await service.from("tasks").select("*").eq("id", taskM).single(), "reload member task") as {
      version: number; title: string; category_id: string; priority: number; position: number;
    };
    const save = await c.rpc("save_board_changes", {
      p_changes: {
        tasks: [{
          op: "update", id: taskM, version: row.version, owner_id: member.id, title: row.title, description: null,
          status: "in_progress", category_id: row.category_id, priority: row.priority, year: YEAR,
          due_date: null, progress: null, position: row.position, started_at: null, completed_at: null, reviewer_id: null,
          moves: [{ from: "short_term", to: "in_progress", moved_at: new Date().toISOString() }],
        }],
      },
    });
    const saved = save.data as { ok?: boolean } | null;
    check("head can save a member's board (save_board_changes)", save.error === null && saved?.ok === true, save.error?.message);
    const savedHistory = must(
      await service.from("task_history").select("changed_by").eq("task_id", taskM).eq("to_status", "in_progress"),
      "reload member history",
    ) as { changed_by: string }[];
    check("history records the head as the one who moved it", savedHistory.every((h) => h.changed_by === head.id));

    const leaves = new Set(((await c.from("leaves").select("owner_id")).data ?? []).map((l: { owner_id: string }) => l.owner_id));
    check("head reads a member's leave", leaves.has(member.id));
    check("head cannot read leave outside the unit", !leaves.has(outsider.id));
    const leaveIns = await c
      .from("leaves")
      .insert({ owner_id: member.id, leave_type: "personal", start_date: "2026-02-02", end_date: "2026-02-02", created_by: head.id });
    check("head cannot record leave for a member", leaveIns.error !== null);

    const catIns = await c.from("categories").insert({ name: "rls_test_head", sort_order: 99 });
    check("head has no admin rights (categories)", catIns.error !== null);

    const dash = await c.rpc("dashboard_summary", { p_year: YEAR });
    const people = ((dash.data as { people?: { id: string }[] } | null)?.people ?? []).map((p) => p.id);
    check(
      "dashboard of a head covers only their unit",
      people.includes(member.id) && people.includes(head.id) && !people.includes(outsider.id) && !people.includes(unitAdmin.id),
      dash.error?.message,
    );

    // FR-33 / BR-61: activity log and the team's day.
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
    const logged = must(
      await service.from("board_activity").select("actor_id, changes").eq("owner_id", member.id).eq("day", today),
      "read activity",
    ) as { actor_id: string; changes: number }[];
    check("a head's change is logged with the head as actor", logged.some((r) => r.actor_id === head.id && r.changes > 0));
    const forge = await member.client
      .from("board_activity")
      .insert({ owner_id: member.id, actor_id: member.id, day: today, changes: 99 });
    check("nobody writes board_activity directly", forge.error !== null);
    const headActivity = new Set(((await c.from("board_activity").select("owner_id")).data ?? []).map((r: { owner_id: string }) => r.owner_id));
    check("head reads the unit's activity", headActivity.has(member.id));
    const outsiderActivity = await outsider.client.from("board_activity").select("owner_id").eq("owner_id", member.id);
    check("others cannot read someone's activity", (outsiderActivity.data ?? []).length === 0);

    type TeamRow = { id: string; status: string };
    const teamOf = async () =>
      (((await c.rpc("team_day_status", { p_date: today })).data as { people?: TeamRow[] } | null)?.people ?? []);
    let team = await teamOf();
    const ids = team.map((p) => p.id);
    check(
      "team day covers the unit only (no admins)",
      ids.includes(member.id) && ids.includes(head.id) && !ids.includes(outsider.id) && !ids.includes(unitAdmin.id),
    );
    const workday = ((await c.rpc("team_day_status", { p_date: today })).data as { workday?: boolean } | null)?.workday;
    if (workday) {
      check("a head's edits do not count as the member's own record", team.find((p) => p.id === member.id)?.status === "missing");
      const own = await member.client.from("tasks").update({ priority: 3 }).eq("id", taskM).select("id");
      team = await teamOf();
      check(
        "the member's own change marks the day as recorded",
        own.error === null && team.find((p) => p.id === member.id)?.status === "done",
        own.error?.message,
      );
    }
    const badge = (await c.rpc("team_missing_count", { p_date: today })).data as number | null;
    const missingNow = (await teamOf()).filter((p) => p.status === "missing").length;
    check("menu badge count equals the missing people of the team day", badge === missingNow, `${badge} vs ${missingNow}`);

    const userTeam = (((await outsider.client.rpc("team_day_status", { p_date: today })).data as { people?: TeamRow[] } | null)?.people ?? []);
    check("a normal user's team day contains only themselves", userTeam.every((p) => p.id === outsider.id));

    const memberSees = new Set(((await member.client.from("tasks").select("owner_id")).data ?? []).map((t: { owner_id: string }) => t.owner_id));
    check("a member cannot see other people's tasks in the unit", [...memberSees].every((id) => id === member.id));

    // BR-63 / BR-64: unit presets.
    const headPreset = await c
      .from("task_title_presets")
      .insert({ name: "rls_test_head_preset", unit_id: "planning", sort_order: 99 })
      .select("id")
      .single();
    check("head adds a preset to their own unit", headPreset.error === null, headPreset.error?.message);
    const sharedByHead = await c.from("task_title_presets").insert({ name: "rls_test_shared", unit_id: null, sort_order: 99 });
    check("head cannot add a shared preset", sharedByHead.error !== null);
    const otherUnit = await c.from("task_title_presets").insert({ name: "rls_test_other", unit_id: "digital_skills", sort_order: 99 });
    check("head cannot add a preset to another unit", otherUnit.error !== null);
    const byMember = await member.client.from("task_title_presets").insert({ name: "rls_test_member", unit_id: "planning", sort_order: 99 });
    check("a member cannot add presets", byMember.error !== null);
    const sharedName = (await service.from("task_title_presets").select("name").is("unit_id", null).limit(1).single()).data as { name: string } | null;
    if (sharedName) {
      const clash = await c.from("task_title_presets").insert({ name: sharedName.name, unit_id: "planning", sort_order: 99 });
      check("a unit preset cannot repeat a shared name", clash.error !== null);
    }
    const sharedId = (await service.from("task_title_presets").select("id").is("unit_id", null).limit(1).single()).data as { id: string } | null;
    if (sharedId) {
      const delShared = await c.from("task_title_presets").delete().eq("id", sharedId.id).select("id");
      check("head cannot delete a shared preset", (delShared.data ?? []).length === 0);
    }

    const academicPreset = (await service.from("task_title_presets").select("id").eq("unit_id", "academic").limit(1).maybeSingle()).data as { id: string } | null;
    const reload = async () =>
      must(await service.from("tasks").select("*").eq("id", taskM).single(), "reload member task") as {
        version: number; title: string; category_id: string; priority: number; position: number; status: string;
        title_preset_id: string | null; updated_at: string;
      };
    const savePreset = async (presetId: string | null | undefined) => {
      const t = await reload();
      return member.client.rpc("save_board_changes", {
        p_changes: {
          tasks: [{
            op: "update", id: taskM, version: t.version, owner_id: member.id, title: t.title, description: null,
            status: t.status, category_id: t.category_id, priority: t.priority, year: YEAR, due_date: null,
            progress: null, position: t.position, started_at: null, completed_at: null, reviewer_id: null,
            ...(presetId !== undefined ? { title_preset_id: presetId } : {}),
            moves: [],
          }],
        },
      });
    };
    const headPresetId = (headPreset.data as { id: string } | null)?.id ?? null;
    const okSave = await savePreset(headPresetId);
    check("a member uses their unit's preset", okSave.error === null && (await reload()).title_preset_id === headPresetId, okSave.error?.message);
    const keep = await savePreset(undefined);
    check("a save without the preset key keeps the stored preset", keep.error === null && (await reload()).title_preset_id === headPresetId);
    if (academicPreset) {
      const wrong = await savePreset(academicPreset.id);
      check("a member cannot use another unit's preset", wrong.error !== null && (await reload()).title_preset_id === headPresetId);
    }
    // Removing the preset: the task becomes "ไม่ระบุ" and is not otherwise touched.
    const beforeDelete = await reload();
    const delOwn = await c.from("task_title_presets").delete().eq("id", headPresetId ?? "").select("id");
    const afterDelete = await reload();
    check(
      "removing a preset clears it from tasks without touching updated_at or version",
      (delOwn.data ?? []).length === 1 && afterDelete.title_preset_id === null &&
        afterDelete.updated_at === beforeDelete.updated_at && afterDelete.version === beforeDelete.version,
    );

    // BR-60: no head rights while on the default password.
    must(await service.from("profiles").update({ must_change_password: true }).eq("id", head.id).select("id"), "flag head");
    const blocked = (await c.from("tasks").select("id").eq("id", taskM)).data ?? [];
    check("head on the default password cannot see members' tasks", blocked.length === 0);
    must(await service.from("profiles").update({ must_change_password: false }).eq("id", head.id).select("id"), "unflag head");

    // A head moved to another unit loses the old one.
    must(await service.from("profiles").update({ unit_id: "digital_skills" }).eq("id", head.id).select("id"), "move head");
    const moved = new Set(((await c.from("tasks").select("id")).data ?? []).map((t: { id: string }) => t.id));
    check("head follows their current unit", moved.has(taskO) && !moved.has(taskM));

    // Leave the BR-27 checks below with the real admins as the only active ones.
    must(await service.from("profiles").update({ is_active: false }).eq("id", unitAdmin.id).select("id"), "deactivate unit admin");
  }

  // ------------------------------------------------------------------ BR-27
  console.log("\nBR-27 (at least one active admin)");
  {
    // Test admin is inactive now, so deactivating every real admin must be rejected
    // as a whole statement, even with the service role.
    const realIds = (realAdmins as { id: string }[]).map((p) => p.id);
    const attempt = await service
      .from("profiles")
      .update({ is_active: false })
      .in("id", realIds)
      .select("id");
    const ok = attempt.error !== null;
    if (!ok) {
      // Trigger did not fire: restore immediately before reporting.
      await service.from("profiles").update({ is_active: true }).in("id", realIds);
    }
    check("cannot deactivate the last active admin", ok, attempt.error ? undefined : "update was allowed");

    const demote = await service.from("profiles").update({ role: "user" }).in("id", realIds).select("id");
    if (demote.error === null) {
      await service.from("profiles").update({ role: "admin" }).in("id", realIds);
    }
    check("cannot demote the last active admin", demote.error !== null, demote.error ? undefined : "update was allowed");
  }
}

main()
  .catch((error: unknown) => {
    failed++;
    console.error(`\nAborted: ${error instanceof Error ? error.message : JSON.stringify(error)}`);
  })
  .finally(async () => {
    console.log("\nCleaning up test data...");
    await cleanup();
    console.log(`\nResult: ${passed} passed, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
  });
