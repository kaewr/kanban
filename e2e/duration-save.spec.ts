// BR-57 (changed 2 Dec 2026): every task entering "เสร็จแล้ว" asks for minutes first
// (cancel = the card stays put); old done tasks without minutes read "0 นาที"; a task entered
// straight in done without minutes (e.g. from an old draft) is named in the error.
import type { Page } from "@playwright/test";
import { expect, loginAs, test } from "./fixtures";
import { answerDurationPrompt, cardByTitle, column, unsavedCount } from "./support/board";
import { currentYear, firstCategory, seedTasks, tasksOf } from "./support/tasks";
import { signedInClient } from "./support/users";

async function addTask(page: Page, columnLabel: string, title: string, categoryId: string) {
  await page.getByRole("button", { name: `เพิ่มงานใน ${columnLabel}` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("ชื่องาน").fill(title);
  await dialog.getByLabel("หมวดหมู่").selectOption(categoryId);
  await dialog.getByRole("button", { name: "เพิ่มงาน" }).click();
  await expect(dialog).toHaveCount(0);
}

test("moving tasks to done asks for minutes; cancel keeps the card where it was", async ({ page, makeUser }) => {
  test.slow();
  const user = await makeUser();
  const category = await firstCategory();
  await loginAs(page, user);

  await addTask(page, "งานค้างระยะสั้น", "ยกเลิกได้", category.id);
  await cardByTitle(page, "ยกเลิกได้").getByRole("button", { name: "ตัวเลือกงาน ยกเลิกได้" }).click();
  await page.getByRole("menuitem", { name: "เสร็จแล้ว" }).click();
  const prompt = page.getByRole("dialog");
  await prompt.getByRole("button", { name: "ย้ายไปเสร็จแล้ว" }).click();
  await expect(prompt.getByText("กรุณากรอกเวลาที่ใช้เป็นจำนวนเต็ม", { exact: false })).toBeVisible();
  await prompt.getByRole("button", { name: "ยกเลิก" }).click();
  await expect(cardByTitle(column(page, "short_term"), "ยกเลิกได้")).toBeVisible();

  for (const [title, minutes] of [["งานหนึ่ง", 15], ["งานสอง", 90]] as const) {
    await addTask(page, "งานค้างระยะสั้น", title, category.id);
    await cardByTitle(page, title).getByRole("button", { name: `ตัวเลือกงาน ${title}` }).click();
    await page.getByRole("menuitem", { name: "เสร็จแล้ว" }).click();
    await answerDurationPrompt(page, minutes);
  }
  await expect(column(page, "done").locator("li[data-task-id]")).toHaveCount(2);
  await expect(cardByTitle(column(page, "done"), "งานสอง").getByTestId("task-duration")).toHaveText("1 ชม. 30 นาที");

  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(unsavedCount(page)).toHaveText("บันทึกแล้ว");
  const rows = await tasksOf(user.id);
  expect(Object.fromEntries(rows.map((r) => [r.title, [r.status, r.duration_minutes]]))).toEqual({
    ยกเลิกได้: ["short_term", null],
    งานหนึ่ง: ["done", 15],
    งานสอง: ["done", 90],
  });
});

test("old done tasks without minutes show 0 and need minutes when edited", async ({ page, makeUser }) => {
  const user = await makeUser();
  const now = new Date().toISOString();
  await seedTasks(user.id, [{ title: "งานเก่า", status: "done", startedAt: now, completedAt: now }]);
  await loginAs(page, user);

  const old = cardByTitle(column(page, "done"), "งานเก่า");
  await expect(old.getByTestId("task-duration")).toHaveText("0 นาที");
  await old.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "ตกลง" }).click();
  await expect(dialog.getByText("กรุณากรอกเวลาที่ใช้ (นาที)")).toBeVisible();
  await dialog.getByLabel("ใช้เวลา (นาที)").fill("20");
  await dialog.getByRole("button", { name: "ตกลง" }).click();
  await expect(old.getByTestId("task-duration")).toHaveText("20 นาที");
});

test("the database refuses a task moved into done without minutes", async ({ makeUser }) => {
  const user = await makeUser();
  const [task] = await seedTasks(user.id, [{ title: "ข้ามหน้าต่าง", status: "in_progress", startedAt: new Date().toISOString() }]);
  const client = await signedInClient(user);
  const { error } = await client.rpc("save_board_changes", {
    p_changes: {
      tasks: [{
        op: "update", id: task.id, version: task.version, title: task.title, description: null, status: "done",
        category_id: task.category_id, priority: task.priority, year: task.year, due_date: null, progress: null,
        position: task.position, started_at: task.started_at, completed_at: null, reviewer_id: null,
        duration_minutes: null, moves: [{ from: "in_progress", to: "done", moved_at: new Date().toISOString() }],
      }],
    },
  });
  expect(error?.message).toContain('กรุณากรอกเวลาที่ใช้ (นาที) ของงาน "ข้ามหน้าต่าง"');
  expect((await tasksOf(user.id))[0]?.status).toBe("in_progress");
});

test("a draft from before BR-57 names the task that needs minutes, then saves once filled", async ({ page, makeUser }) => {
  test.slow();
  const user = await makeUser();
  const category = await firstCategory();
  const year = await currentYear();
  const now = new Date().toISOString();
  // A task created straight in done by the previous version: no durationMinutes field at all.
  const oldTask = {
    id: crypto.randomUUID(), ownerId: user.id, title: "งานจากร่างเก่า", description: null, status: "done",
    categoryId: category.id, priority: 2, year, dueDate: null, progress: null, position: 1024,
    carriedFromYear: null, startedAt: now, completedAt: now, version: 1, isDeleted: false, createdAt: now,
    isNew: true, moves: [{ from: null, to: "done", movedAt: now }],
  };
  await page.addInitScript(
    ([key, value]) => window.localStorage.setItem(key, value),
    [`kanban:draft:${user.id}:${year}`, JSON.stringify({ v: 1, savedAt: now, tasks: [oldTask] })] as const,
  );
  await loginAs(page, user);
  await page.getByRole("button", { name: "กู้คืน" }).click();

  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(page.getByTestId("save-error")).toContainText('กรุณากรอกเวลาที่ใช้ (นาที) ของงาน "งานจากร่างเก่า"');
  expect(await tasksOf(user.id)).toHaveLength(0); // nothing was sent

  await cardByTitle(page, "งานจากร่างเก่า").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/ใช้เวลา \(นาที\)/).fill("40");
  await dialog.getByRole("button", { name: "ตกลง" }).click();
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(unsavedCount(page)).toHaveText("บันทึกแล้ว");
  expect((await tasksOf(user.id))[0]?.duration_minutes).toBe(40);
});
