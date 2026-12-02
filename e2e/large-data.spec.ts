// v1.7.1: reads that pass the API's 1000-row limit are paged (fetchAll). Before the fix the backup
// file and the board silently dropped everything after the first 1000 rows.
import { expect, loginAs, test } from "./fixtures";
import { card } from "./support/board";
import { seedTasks } from "./support/tasks";
import { service } from "./support/users";

const MOVES = 1100;

/** One task in "กำลังทำ" with MOVES history rows; the newest one (1 Dec 2026, 12:00 Bangkok) last. */
async function seedLongHistory(ownerId: string) {
  const [task] = await seedTasks(ownerId, [{ title: "งานที่ย้ายบ่อย", status: "in_progress", startedAt: "2026-10-01T00:00:00Z" }]);
  const start = Date.parse("2026-10-01T00:00:00Z");
  const rows = Array.from({ length: MOVES - 1 }, (_, i) => ({
    task_id: task.id,
    from_status: "short_term",
    to_status: "in_progress",
    changed_by: ownerId,
    changed_at: new Date(start + i * 60_000).toISOString(),
  }));
  rows.push({
    task_id: task.id,
    from_status: "review",
    to_status: "in_progress",
    changed_by: ownerId,
    changed_at: "2026-12-01T05:00:00.000Z",
  });
  const { error } = await service().from("task_history").insert(rows);
  if (error) throw new Error(error.message);
  return task;
}

test("the backup file holds every history row past 1000", async ({ page, makeUser }) => {
  test.slow();
  const admin = await makeUser({ role: "admin" });
  const user = await makeUser();
  const task = await seedLongHistory(user.id);

  await loginAs(page, admin);
  const res = await page.request.get("/api/admin/backup");
  expect(res.status()).toBe(200);
  const backup = (await res.json()) as { data: { task_history: { task_id: string }[] } };
  expect(backup.data.task_history.filter((h) => h.task_id === task.id)).toHaveLength(MOVES);
});

test("the board shows the newest move of a task with more than 1000 moves", async ({ page, makeUser }) => {
  test.slow();
  const user = await makeUser();
  const task = await seedLongHistory(user.id);

  await loginAs(page, user);
  await expect(card(page, task.id).getByTestId("task-arrived")).toHaveText("1 ธ.ค. 2569 12:00");
});
