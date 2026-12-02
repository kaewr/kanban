// FR-37 (BR-69..71): the reviewer's work is a task on the reviewer's own board. "ตรวจ: <title>" is
// created in กำลังทำ when the review is requested, stays there while the task goes back and forth,
// and goes to เสร็จแล้ว with the reviewed task. Its column cannot be changed by hand.
import type { Page } from "@playwright/test";
import { expect, gotoReady, loginAs, test } from "./fixtures";
import { cardByTitle, column, mouseDrag, unsavedCount } from "./support/board";
import { seedTasks, type SeedTask } from "./support/tasks";
import { service, signedInClient, type TestUser } from "./support/users";
import type { Tables } from "../src/types/database";

type Task = Tables<"tasks">;

async function sendToReview(page: Page, title: string, reviewer: TestUser) {
  await cardByTitle(page, title).getByRole("button", { name: `ตัวเลือกงาน ${title}` }).click();
  await page.getByRole("menuitem", { name: "รอตรวจสอบ" }).click();
  const picker = page.getByRole("dialog", { name: "ส่งให้ใครตรวจ?" });
  await picker.getByLabel("ผู้ตรวจ").selectOption({ label: reviewer.displayName });
  await picker.getByRole("button", { name: "เลือกผู้ตรวจ" }).click();
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(unsavedCount(page)).toHaveText("บันทึกแล้ว");
}

async function reviewTasksOf(reviewerId: string) {
  const { data } = await service()
    .from("tasks")
    .select("id, title, status, is_deleted, duration_minutes, review_of_task_id, category_id, priority, description")
    .eq("owner_id", reviewerId);
  return (data ?? []).filter((t) => t.review_of_task_id !== null);
}

async function current(id: string): Promise<Task> {
  const { data } = await service().from("tasks").select("*").eq("id", id).single();
  return data as Task;
}

/** Owner's save through the RPC (same payload the board sends). */
async function saveAs(user: TestUser, task: Task, change: Partial<{ status: string; reviewer_id: string | null; delete: boolean }>) {
  const client = await signedInClient(user);
  const now = new Date().toISOString();
  const status = change.status ?? task.status;
  const item = change.delete
    ? { op: "delete", id: task.id, version: task.version, title: task.title }
    : {
        op: "update", id: task.id, version: task.version, owner_id: task.owner_id, title: task.title,
        description: task.description, status, category_id: task.category_id, priority: task.priority,
        year: task.year, due_date: task.due_date, progress: task.progress, position: task.position,
        started_at: task.started_at ?? now, completed_at: status === "done" ? now : null,
        reviewer_id: change.reviewer_id ?? null, duration_minutes: status === "done" ? 20 : null,
        moves: status !== task.status ? [{ from: task.status, to: status, moved_at: now }] : [],
      };
  return client.rpc("save_board_changes", { p_changes: { tasks: [item] } });
}

const inProgress = (title: string): SeedTask => ({ title, status: "in_progress", startedAt: new Date().toISOString() });

test("review task follows the review on the reviewer's board, then is done with the minutes given", async ({
  browser,
  makeUser,
}) => {
  test.slow();
  const owner = await makeUser();
  const reviewer = await makeUser();
  await seedTasks(owner.id, [{ ...inProgress("รายงานประจำเดือน"), priority: 3 }]);

  const ownerPage = await browser.newPage();
  await loginAs(ownerPage, owner);
  await sendToReview(ownerPage, "รายงานประจำเดือน", reviewer);

  // Created in the reviewer's กำลังทำ, copied from the owner's task.
  const [created] = await reviewTasksOf(reviewer.id);
  expect(created).toMatchObject({ title: "ตรวจ: รายงานประจำเดือน", status: "in_progress", priority: 3 });
  expect(created.description).toBe(`ของ ${owner.displayName}`);

  const reviewerPage = await browser.newPage();
  await loginAs(reviewerPage, reviewer);
  const reviewCard = cardByTitle(column(reviewerPage, "in_progress"), "ตรวจ: รายงานประจำเดือน");
  await expect(reviewCard.getByTestId("task-review-badge")).toHaveText("งานตรวจ");
  // Its column cannot be changed by hand: no "ย้ายไป", dragging to done does nothing.
  await reviewCard.getByRole("button", { name: "ตัวเลือกงาน ตรวจ: รายงานประจำเดือน" }).click();
  await expect(reviewerPage.getByRole("menuitem", { name: "ไปหน้าตรวจงาน" })).toBeVisible();
  await expect(reviewerPage.getByRole("menuitem", { name: "เสร็จแล้ว" })).toHaveCount(0);
  await reviewerPage.keyboard.press("Escape");
  await mouseDrag(reviewerPage, reviewCard, column(reviewerPage, "done").getByTestId("column-drop"));
  await expect(cardByTitle(column(reviewerPage, "in_progress"), "ตรวจ: รายงานประจำเดือน")).toBeVisible();
  await expect(unsavedCount(reviewerPage)).toHaveText("ไม่มีรายการที่ยังไม่บันทึก");

  // Sent back: still กำลังทำ. Sent again: the same review task (no second one).
  await gotoReady(reviewerPage, "/reviews");
  const item = reviewerPage.locator('li[data-review-title="รายงานประจำเดือน"]');
  await item.getByRole("button", { name: "ส่งกลับแก้" }).click();
  await expect(item).toHaveCount(0);
  expect((await reviewTasksOf(reviewer.id)).map((t) => t.status)).toEqual(["in_progress"]);
  await ownerPage.reload();
  await sendToReview(ownerPage, "รายงานประจำเดือน", reviewer);
  expect(await reviewTasksOf(reviewer.id)).toHaveLength(1);

  // Approved with minutes: both done, the minutes on the reviewer's task.
  await reviewerPage.reload();
  await item.getByLabel("ใช้เวลาตรวจ (นาที) ไม่บังคับ").fill("15");
  await item.getByRole("button", { name: "ผ่าน" }).click();
  await expect(item).toHaveCount(0);
  const [done] = await reviewTasksOf(reviewer.id);
  expect(done).toMatchObject({ status: "done", duration_minutes: 15 });
  await gotoReady(reviewerPage, "/board");
  await expect(cardByTitle(column(reviewerPage, "done"), "ตรวจ: รายงานประจำเดือน").getByTestId("task-duration")).toHaveText(
    "15 นาที",
  );

  await ownerPage.close();
  await reviewerPage.close();
});

test("owner closing the task, changing reviewer or deleting it updates the review tasks", async ({ makeUser }) => {
  test.slow();
  const owner = await makeUser();
  const first = await makeUser();
  const second = await makeUser();
  const [closed, switched, removed] = await seedTasks(owner.id, [inProgress("ปิดเอง"), inProgress("เปลี่ยนคน"), inProgress("ลบทิ้ง")]);

  // Ask `first` to review all three.
  for (const t of [closed, switched, removed]) {
    expect((await saveAs(owner, await current(t.id), { status: "review", reviewer_id: first.id })).error).toBeNull();
  }
  expect(await reviewTasksOf(first.id)).toHaveLength(3);

  // Owner confirms it is fine (moves to done): the review task is done too.
  expect((await saveAs(owner, await current(closed.id), { status: "done" })).error).toBeNull();
  // Owner picks someone else: the first reviewer's unfinished review task goes away.
  expect((await saveAs(owner, await current(switched.id), { status: "review", reviewer_id: second.id })).error).toBeNull();
  // Owner deletes the task: its unfinished review task goes away.
  expect((await saveAs(owner, await current(removed.id), { delete: true })).error).toBeNull();

  const byTitle = Object.fromEntries((await reviewTasksOf(first.id)).map((t) => [t.title, [t.status, t.is_deleted]]));
  expect(byTitle).toEqual({
    "ตรวจ: ปิดเอง": ["done", false],
    "ตรวจ: เปลี่ยนคน": ["in_progress", true],
    "ตรวจ: ลบทิ้ง": ["in_progress", true],
  });
  expect((await reviewTasksOf(second.id)).map((t) => t.title)).toEqual(["ตรวจ: เปลี่ยนคน"]);
});

test("the database refuses moving a review task by hand and owners cannot see it", async ({ makeUser }) => {
  const owner = await makeUser();
  const reviewer = await makeUser();
  const [task] = await seedTasks(owner.id, [inProgress("ตรวจแล้วย้ายเองไม่ได้")]);
  expect((await saveAs(owner, await current(task.id), { status: "review", reviewer_id: reviewer.id })).error).toBeNull();
  const [mirror] = await reviewTasksOf(reviewer.id);

  const moved = await saveAs(reviewer, await current(mirror.id), { status: "done" });
  expect(moved.error?.message).toContain("เป็นงานตรวจ ย้ายคอลัมน์เองไม่ได้");
  expect((await current(mirror.id)).status).toBe("in_progress");

  const ownerClient = await signedInClient(owner);
  const { data } = await ownerClient.from("tasks").select("id").eq("id", mirror.id);
  expect(data).toEqual([]);
});
