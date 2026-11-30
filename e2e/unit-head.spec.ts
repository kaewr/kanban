// FR-21 / BR-60 unit heads: edit the boards of their own unit, see the unit's dashboard,
// no admin pages, must change the default password first.
import type { Page } from "@playwright/test";
import { defaultPasswordBanner, expect, gotoReady, loginAs, test } from "./fixtures";
import { cardByTitle, column, unsavedCount } from "./support/board";
import { firstCategory, historyOf, seedTasks, tasksOf } from "./support/tasks";
import { defaultPassword, getProfile } from "./support/users";

const banner = (page: Page) => page.getByTestId("foreign-board-banner");
const ownerSelect = (page: Page) => page.getByLabel("เลือกบอร์ดของผู้ใช้");

test.describe("FR-21 unit head", () => {
  test("opens and edits a member's board; other units and admins are out of reach", async ({ page, makeUser }) => {
    test.slow();
    const head = await makeUser({ role: "head", unitId: "planning" });
    const member = await makeUser({ unitId: "planning" });
    const outsider = await makeUser({ unitId: "digital_skills" });
    const unitAdmin = await makeUser({ role: "admin", unitId: "planning" });
    const category = await firstCategory();
    const [task] = await seedTasks(member.id, [{ title: "งานของน้องในงาน", status: "short_term" }]);
    await seedTasks(outsider.id, [{ title: "งานของคนนอกงาน", status: "short_term" }]);

    await loginAs(page, head);
    const options = ownerSelect(page).locator("option");
    await expect(ownerSelect(page).locator(`option[value="${member.id}"]`)).toHaveCount(1);
    await expect(ownerSelect(page).locator(`option[value="${outsider.id}"]`)).toHaveCount(0);
    await expect(ownerSelect(page).locator(`option[value="${unitAdmin.id}"]`)).toHaveCount(0);
    expect(await options.count()).toBeGreaterThanOrEqual(2);

    await ownerSelect(page).selectOption(member.id);
    await expect(page).toHaveURL(new RegExp(`/board\\?user=${member.username}&year=\\d+$`));
    await expect(banner(page)).toContainText(member.displayName);
    await expect(cardByTitle(column(page, "short_term"), "งานของน้องในงาน")).toBeVisible();

    await page.getByRole("button", { name: "ตัวเลือกงาน งานของน้องในงาน" }).click();
    await page.getByRole("menuitem", { name: "กำลังทำ" }).click();
    await page.getByRole("button", { name: "เพิ่มงานใน งานค้างระยะสั้น" }).click();
    await page.getByRole("dialog").getByLabel("ชื่องาน").fill("งานที่หัวหน้าเพิ่มให้");
    await page.getByRole("dialog").getByLabel("หมวดหมู่").selectOption(category.id);
    await page.getByRole("dialog").getByRole("button", { name: "เพิ่มงาน" }).click();
    await page.getByRole("button", { name: "บันทึก", exact: true }).click();
    await expect(unsavedCount(page)).toHaveText("บันทึกแล้ว");

    const rows = await tasksOf(member.id);
    expect(rows.find((r) => r.id === task.id)).toMatchObject({ status: "in_progress" });
    expect(rows.find((r) => r.title === "งานที่หัวหน้าเพิ่มให้")).toMatchObject({ owner_id: member.id });
    expect(await historyOf(task.id)).toEqual([expect.objectContaining({ to_status: "in_progress", changed_by: head.id })]);

    // A board outside the unit is not found (notFound()), never shown.
    await gotoReady(page, `/board?user=${outsider.username}`);
    await expect(page.getByText("404")).toBeVisible();
    await expect(cardByTitle(page, "งานของคนนอกงาน")).toHaveCount(0);
    await expect(banner(page)).toHaveCount(0);
  });

  test("dashboard covers the unit, no admin menu or pages", async ({ page, makeUser }) => {
    const head = await makeUser({ role: "head", unitId: "planning" });
    const member = await makeUser({ unitId: "planning" });
    const outsider = await makeUser({ unitId: "digital_skills" });
    await seedTasks(member.id, [{ title: "งานในงานแผน", status: "short_term" }]);

    await loginAs(page, head);
    await expect(page.getByRole("navigation").getByRole("link", { name: "Admin" })).toHaveCount(0);

    await gotoReady(page, "/dashboard");
    await expect(page.getByText("ภาพรวมของคนในงานแผนงาน")).toBeVisible();
    await expect(page.getByLabel("สังกัดงาน")).toHaveCount(0); // only admins pick a unit
    const people = page.getByTestId("people-table");
    await expect(people.locator(`[data-person="${member.displayName}"]`)).toBeVisible();
    await expect(people.locator(`[data-person="${outsider.displayName}"]`)).toHaveCount(0);
    await page.getByLabel("บุคคล").selectOption(member.id);
    await expect(page).toHaveURL(new RegExp(`user=${member.id}`));

    await gotoReady(page, "/admin");
    await expect(page).toHaveURL(/\/board$/);
    const api = await page.request.post("/api/admin/users", { data: { displayName: "ทดสอบ e2e_head", unitId: "planning", role: "user" } });
    expect(api.status()).toBe(403);
  });

  test("BR-60: a head on the default password must change it first", async ({ page, makeUser }) => {
    const head = await makeUser({ role: "head", unitId: "planning", mustChangePassword: true });
    await loginAs(page, { displayName: head.displayName, password: defaultPassword() }, /\/profile\?reason=/);
    await expect(page.getByTestId("admin-must-change")).toContainText("บัญชีหัวหน้างานยังใช้รหัสผ่านเริ่มต้น");
    await expect(defaultPasswordBanner(page)).toContainText("หัวหน้างานต้องเปลี่ยนรหัสผ่านเริ่มต้นก่อนใช้งาน");
    await page.goto("/board");
    await expect(page).toHaveURL(/\/profile\?reason=admin-must-change-password$/);
  });

  test("admin makes someone a unit head", async ({ page, makeUser }) => {
    const admin = await makeUser({ role: "admin" });
    const user = await makeUser({ unitId: "planning" });
    await loginAs(page, admin);
    await gotoReady(page, "/admin/users");
    await page.getByRole("button", { name: `แก้ไข ${user.displayName}` }).click();
    await page.getByRole("dialog").getByLabel("บทบาท").selectOption({ label: "หัวหน้างาน" });
    await page.getByRole("dialog").getByRole("button", { name: "บันทึก" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await getProfile(user.username)).toMatchObject({ role: "head" });
  });
});
