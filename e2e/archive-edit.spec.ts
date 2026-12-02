// FR-40 / BR-74: archived work can be opened, edited and deleted from the archive (saved at once);
// its column, dates, due date and year are locked for everyone but admins, on the archive page,
// on the board and in save_board_changes.
import { expect, gotoReady, loginAs, test } from "./fixtures";
import { card, cardByTitle, column, columnList, mouseDrag } from "./support/board";
import { seedTasks, tasksOf } from "./support/tasks";
import { signedInClient, type TestUser } from "./support/users";
import type { Tables } from "../src/types/database";

const day = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * day).toISOString();

/** The board's save for one task, with some fields changed. */
async function saveAs(user: TestUser, task: Tables<"tasks">, change: Record<string, unknown>) {
  const client = await signedInClient(user);
  return client.rpc("save_board_changes", {
    p_changes: {
      tasks: [{
        op: "update", id: task.id, version: task.version, owner_id: task.owner_id, title: task.title,
        description: task.description, status: task.status, category_id: task.category_id, priority: task.priority,
        year: task.year, due_date: task.due_date, progress: task.progress, position: task.position,
        started_at: task.started_at, completed_at: task.completed_at, reviewer_id: null,
        duration_minutes: task.duration_minutes, moves: [], ...change,
      }],
    },
  });
}

test("edit and delete archived work from the archive; dates stay locked", async ({ page, makeUser }) => {
  test.slow();
  const user = await makeUser();
  const [kept] = await seedTasks(user.id, [
    { title: "งานเก่าแก้ได้", status: "done", startedAt: ago(21), completedAt: ago(20), dueDate: "2026-11-01", durationMinutes: 30 },
    { title: "งานเก่าจะลบ", status: "done", startedAt: ago(16), completedAt: ago(15), durationMinutes: 10 },
  ]);
  await loginAs(page, user);
  await gotoReady(page, "/archive");

  await page.getByRole("button", { name: "ดูและแก้ไขงาน งานเก่าแก้ได้" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("task-locked-note")).toBeVisible();
  for (const label of ["วันกำหนดเสร็จ", "วันเวลาเริ่ม", "วันเวลาเสร็จ", "ปี"]) {
    await expect(dialog.getByLabel(label, { exact: true })).toBeDisabled();
  }
  await dialog.getByLabel("ชื่องาน").fill("งานเก่าแก้แล้ว");
  await dialog.getByLabel("ใช้เวลา (นาที)").fill("45");
  await dialog.getByRole("button", { name: "ตกลง" }).click();
  await expect(page.getByTestId("archive-save-status")).toHaveText("บันทึกแล้ว");
  await expect(page.locator('tr[data-task-title="งานเก่าแก้แล้ว"] [data-col="duration"]')).toHaveText("45 นาที");

  await page.getByRole("button", { name: "ลบงาน งานเก่าจะลบ" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "ลบงาน" }).click();
  await expect(page.locator('tr[data-task-title="งานเก่าจะลบ"]')).toHaveCount(0);
  await expect(page.getByTestId("archive-save-status")).toHaveText("บันทึกแล้ว");

  const rows = await tasksOf(user.id);
  const edited = rows.find((r) => r.id === kept.id);
  expect(edited).toMatchObject({ title: "งานเก่าแก้แล้ว", duration_minutes: 45, status: "done", due_date: "2026-11-01" });
  expect(edited?.completed_at && Date.parse(edited.completed_at)).toBe(Date.parse(kept.completed_at!));
  expect(rows.find((r) => r.title === "งานเก่าจะลบ")?.is_deleted).toBe(true);
});

test("on the board archived work cannot change column", async ({ page, makeUser }) => {
  test.slow();
  const user = await makeUser();
  const [old] = await seedTasks(user.id, [{ title: "ในคลังบนบอร์ด", status: "done", startedAt: ago(11), completedAt: ago(10), durationMinutes: 5 }]);
  await loginAs(page, user);
  await page.getByLabel("ค้นหางาน").fill("ในคลังบนบอร์ด");
  const archived = cardByTitle(column(page, "done"), "ในคลังบนบอร์ด");
  await archived.getByRole("button", { name: "ตัวเลือกงาน ในคลังบนบอร์ด" }).click();
  await expect(page.getByTestId("task-archive-locked")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "กำลังทำ" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await mouseDrag(page, card(page, old.id), columnList(page, "in_progress"));
  await expect(cardByTitle(column(page, "done"), "ในคลังบนบอร์ด")).toBeVisible();
  await expect(page.getByTestId("unsaved-count")).toHaveText("ไม่มีรายการที่ยังไม่บันทึก");
});

test("the database locks archived work for users and heads, not for admins", async ({ page, makeUser }) => {
  test.slow();
  const head = await makeUser({ role: "head", unitId: "planning" });
  const user = await makeUser({ unitId: "planning" });
  const admin = await makeUser({ role: "admin" });
  const [task] = await seedTasks(user.id, [{ title: "ล็อกในฐานข้อมูล", status: "done", startedAt: ago(30), completedAt: ago(29), durationMinutes: 20 }]);

  const moved = await saveAs(user, task, { status: "in_progress", completed_at: null, moves: [{ from: "done", to: "in_progress", moved_at: new Date().toISOString() }] });
  expect(moved.error?.message).toContain("อยู่ในคลังงานเสร็จ");
  const redated = await saveAs(head, task, { completed_at: ago(1) });
  expect(redated.error?.message).toContain("อยู่ในคลังงานเสร็จ");
  // Other fields are fine.
  expect((await saveAs(user, task, { title: "ล็อกในฐานข้อมูล (แก้ชื่อ)", duration_minutes: 25 })).error).toBeNull();

  // Admins may change the dates (and the archive dialog is not locked for them).
  const [current] = await tasksOf(user.id);
  expect((await saveAs(admin, current, { completed_at: ago(2) })).error).toBeNull();
  const [second] = await seedTasks(user.id, [{ title: "แอดมินเปิดดู", status: "done", startedAt: ago(30), completedAt: ago(28), durationMinutes: 5 }]);
  await loginAs(page, admin);
  const { data: owner } = await (await signedInClient(admin)).from("profiles").select("username").eq("id", user.id).single();
  await gotoReady(page, `/archive?user=${owner!.username}`);
  await page.getByRole("button", { name: `ดูและแก้ไขงาน ${second.title}` }).click();
  await expect(page.getByRole("dialog").getByTestId("task-locked-note")).toHaveCount(0);
  await expect(page.getByRole("dialog").getByLabel("วันเวลาเสร็จ", { exact: true })).toBeEnabled();
});
