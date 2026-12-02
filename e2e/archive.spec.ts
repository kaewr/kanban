// FR-36: "เสร็จแล้ว" keeps the last 7 days; older finished work is in "คลังงานเสร็จ", reached
// from the column and from the header's account menu.
import { expect, gotoReady, loginAs, test } from "./fixtures";
import { cardByTitle, column, unsavedCount } from "./support/board";
import { seedTasks } from "./support/tasks";
import { service } from "./support/users";

const day = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * day).toISOString();

async function seedDone(ownerId: string) {
  const { data: preset } = await service().from("task_title_presets").select("id, name").is("unit_id", null).limit(1).single();
  await seedTasks(ownerId, [
    { title: "เสร็จวันนี้", status: "done", startedAt: ago(1), completedAt: ago(0) },
    { title: "เสร็จ 10 วันก่อน", status: "done", startedAt: ago(11), completedAt: ago(10), titlePresetId: preset!.id, durationMinutes: 45 },
    { title: "เสร็จ 20 วันก่อน", status: "done", startedAt: ago(21), completedAt: ago(20), description: "มีรายละเอียด" },
  ]);
  return preset!;
}

test("the board shows the last 7 days of done work and links to the archive", async ({ page, makeUser }) => {
  test.slow();
  const user = await makeUser();
  const preset = await seedDone(user.id);
  await loginAs(page, user);

  const done = column(page, "done");
  await expect(cardByTitle(done, "เสร็จวันนี้")).toBeVisible();
  await expect(cardByTitle(done, "เสร็จ 10 วันก่อน")).toHaveCount(0);
  const link = done.getByTestId("column-archive-link");
  await expect(link).toContainText("งานเสร็จเกิน 7 วัน 2 งาน");

  // Board search still finds archived work (to edit it).
  await page.getByLabel("ค้นหางาน").fill("10 วันก่อน");
  await expect(cardByTitle(done, "เสร็จ 10 วันก่อน")).toBeVisible();
  await page.getByLabel("ค้นหางาน").fill("");

  await link.click();
  await expect(page).toHaveURL(/\/archive\?year=\d+$/);
  const table = page.getByTestId("archive-table");
  await expect(table.locator("tbody tr")).toHaveCount(2);
  // Most recently finished first.
  await expect(table.locator("tbody tr").first()).toHaveAttribute("data-task-title", "เสร็จ 10 วันก่อน");
  const row = table.locator('tr[data-task-title="เสร็จ 10 วันก่อน"]');
  await expect(row).toContainText(preset.name);
  await expect(row.locator('[data-col="duration"]')).toHaveText("45 นาที");
  await expect(table.locator('tr[data-task-title="เสร็จ 20 วันก่อน"] [data-col="duration"]')).toHaveText("0 นาที");

  await page.getByLabel("ค้นหางานในคลัง").fill("รายละเอียด");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(page.getByTestId("archive-count")).toHaveText("แสดง 1 จาก 2 งาน");
  await page.getByLabel("ค้นหางานในคลัง").fill("");
  await page.getByLabel("กรองหัวข้องาน").selectOption(preset.name);
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await page.getByLabel("กรองหัวข้องาน").selectOption({ label: "ไม่ระบุ" });
  await expect(table.locator('tr[data-task-title="เสร็จ 20 วันก่อน"]')).toBeVisible();
});

test("the account menu leads to the archive and the profile, and logging out asks about unsaved work", async ({
  page,
  makeUser,
}) => {
  test.slow();
  const user = await makeUser();
  await seedTasks(user.id, [{ title: "งานค้าง", status: "short_term" }]);
  await loginAs(page, user);

  await page.getByTestId("user-menu").click();
  await page.getByRole("menuitem", { name: "คลังงานเสร็จ" }).click();
  await expect(page).toHaveURL(/\/archive$/);
  await expect(page.getByText("ยังไม่มีงานเสร็จที่เก่ากว่า 7 วันในปีนี้")).toBeVisible();

  await page.getByTestId("user-menu").click();
  await page.getByRole("menuitem", { name: "ข้อมูลผู้ใช้" }).click();
  await expect(page).toHaveURL(/\/profile$/);

  // Unsaved change on the board -> logging out from the menu asks first.
  await gotoReady(page, "/board");
  await page.getByRole("button", { name: "ตัวเลือกงาน งานค้าง" }).click();
  await page.getByRole("menuitem", { name: "กำลังทำ" }).click();
  await expect(unsavedCount(page)).toHaveText("ยังไม่บันทึก 1 รายการ");
  await page.getByTestId("user-menu").click();
  await page.getByRole("menuitem", { name: "ออกจากระบบ" }).click();
  const confirm = page.getByRole("dialog");
  await expect(confirm).toContainText("ถ้าออกจากระบบตอนนี้การเปลี่ยนแปลงจะหายไป");
  await confirm.getByRole("button", { name: "อยู่ต่อ" }).click();
  await expect(page).toHaveURL(/\/board/);
  // v1.7.1: a link afterwards shows the usual text (the draft is kept), not the logout one.
  await page.getByRole("navigation").getByRole("link", { name: "Dashboard" }).click();
  await expect(confirm).toContainText("จะถูกเก็บเป็นร่างในเครื่องนี้");
  await confirm.getByRole("button", { name: "อยู่ต่อ" }).click();

  await page.getByRole("button", { name: "บันทึก", exact: true }).click();
  await expect(unsavedCount(page)).toHaveText("บันทึกแล้ว");
  await page.getByTestId("user-menu").click();
  await page.getByRole("menuitem", { name: "ออกจากระบบ" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("only heads and admins open someone else's archive", async ({ page, makeUser }) => {
  test.slow();
  const head = await makeUser({ role: "head", unitId: "planning" });
  const member = await makeUser({ unitId: "planning" });
  const other = await makeUser({ unitId: "planning" });
  await seedDone(member.id);

  // A user's ?user= is ignored: they see their own (empty) archive.
  await loginAs(page, other);
  const { data: memberProfile } = await service().from("profiles").select("username").eq("id", member.id).single();
  await gotoReady(page, `/archive?user=${memberProfile!.username}`);
  await expect(page.getByText("ยังไม่มีงานเสร็จที่เก่ากว่า 7 วันในปีนี้")).toBeVisible();
  await expect(page.getByLabel("คลังงานของ")).toHaveCount(0);

  await page.context().clearCookies();
  await loginAs(page, head);
  await gotoReady(page, `/archive?user=${memberProfile!.username}`);
  await expect(page.getByText(`ของ ${member.displayName}`, { exact: false })).toBeVisible();
  await expect(page.getByTestId("archive-table").locator("tbody tr")).toHaveCount(2);
});
