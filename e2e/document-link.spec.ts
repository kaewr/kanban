// FR-34: optional document link on a task, http(s) only, opened from the card.
import { expect, loginAs, test } from "./fixtures";
import { cardByTitle, column, unsavedCount } from "./support/board";
import { firstCategory, seedTasks, tasksOf } from "./support/tasks";
import { signedInClient } from "./support/users";

test("adds, validates and opens a document link", async ({ page, makeUser }) => {
  test.slow();
  const user = await makeUser();
  const category = await firstCategory();
  await loginAs(page, user);

  await page.getByRole("button", { name: "เพิ่มงานใน งานค้างระยะสั้น" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("ชื่องาน").fill("มีเอกสาร");
  await dialog.getByLabel("หมวดหมู่").selectOption(category.id);
  const link = dialog.getByLabel("ลิงก์เอกสาร (ไม่บังคับ)");
  await link.fill("javascript:alert(1)");
  await dialog.getByRole("button", { name: "เพิ่มงาน" }).click();
  await expect(dialog.getByText("ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://", { exact: false })).toBeVisible();
  await link.fill("https://example.com/doc/42");
  await dialog.getByRole("button", { name: "เพิ่มงาน" }).click();
  await expect(dialog).toHaveCount(0);

  const card = cardByTitle(column(page, "short_term"), "มีเอกสาร");
  const open = card.getByTestId("task-document-link");
  await expect(open).toHaveAttribute("href", "https://example.com/doc/42");
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(open).toHaveAttribute("rel", /noopener/);

  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(unsavedCount(page)).toHaveText("บันทึกแล้ว");
  expect((await tasksOf(user.id))[0]?.document_url).toBe("https://example.com/doc/42");

  // Clearing the field removes the link.
  await card.click();
  await page.getByRole("dialog").getByLabel("ลิงก์เอกสาร (ไม่บังคับ)").fill("");
  await page.getByRole("dialog").getByRole("button", { name: "ตกลง" }).click();
  await expect(card.getByTestId("task-document-link")).toHaveCount(0);
  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(unsavedCount(page)).toHaveText("บันทึกแล้ว");
  expect((await tasksOf(user.id))[0]?.document_url).toBeNull();
});

test("the database refuses non-http links and keeps the link when an old page leaves it out", async ({ makeUser }) => {
  const user = await makeUser();
  const [task] = await seedTasks(user.id, [{ title: "ลิงก์เดิม", status: "short_term" }]);
  const client = await signedInClient(user);
  const item = (extra: Record<string, unknown>, version: number) => ({
    tasks: [{
      op: "update", id: task.id, version, title: task.title, description: null, status: "short_term",
      category_id: task.category_id, priority: task.priority, year: task.year, due_date: null, progress: null,
      position: task.position, started_at: null, completed_at: null, reviewer_id: null, duration_minutes: null,
      moves: [], ...extra,
    }],
  });

  const bad = await client.rpc("save_board_changes", { p_changes: item({ document_url: "data:text/html,x" }, task.version) });
  expect(bad.error?.message).toContain("ลิงก์เอกสารของงาน");

  const ok = await client.rpc("save_board_changes", { p_changes: item({ document_url: "https://example.com/a" }, task.version) });
  expect(ok.error).toBeNull();
  // A page opened before v1.7.0 sends no document_url: the link stays.
  const old = await client.rpc("save_board_changes", { p_changes: item({ title: "แก้จากแท็บเก่า" }, task.version + 1) });
  expect(old.error).toBeNull();
  const [row] = await tasksOf(user.id);
  expect(row?.title).toBe("แก้จากแท็บเก่า");
  expect(row?.document_url).toBe("https://example.com/a");
});
