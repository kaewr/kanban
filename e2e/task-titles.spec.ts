// BR-51 / BR-63 / BR-64 title presets ("หัวข้องาน"): stored with the task, shared and
// per-unit lists, heads manage their unit's. BR-52 due date defaults to today for new tasks.
import type { Page } from "@playwright/test";
import { expect, gotoReady, loginAs, test } from "./fixtures";
import { cardByTitle, unsavedCount } from "./support/board";
import { firstCategory, seedTasks, tasksOf } from "./support/tasks";
import { service } from "./support/users";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
const presetSelect = (page: Page) => page.getByRole("dialog").getByLabel("หัวข้องาน");

async function sharedPreset(): Promise<{ id: string; name: string }> {
  const { data } = await service().from("task_title_presets").select("id, name").is("unit_id", null).order("sort_order").limit(1).single();
  return data!;
}

test.describe("title presets", () => {
  test("admin adds, renames, reorders and removes a shared preset; removed means ไม่ระบุ", async ({ page, makeUser }) => {
    test.slow();
    const admin = await makeUser({ role: "admin" });
    const user = await makeUser();
    const name = `e2e_หัวข้อ_${Date.now()}`;
    try {
      await loginAs(page, admin);
      await gotoReady(page, "/admin");
      await page.getByRole("link", { name: /หัวข้องาน/ }).click();
      await expect(page).toHaveURL(/\/task-titles$/);

      await page.getByLabel("เพิ่มใน").selectOption({ label: "หัวข้อกลาง (ทุกงาน)" });
      await page.getByLabel(/^เพิ่มหัวข้องาน/).fill(name);
      await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
      const shared = page.getByTestId("preset-scope-shared").getByTestId("preset-list");
      await expect(shared.locator("li").last()).toHaveAttribute("data-preset", name);

      // Duplicate (ignoring case and spaces) is flagged before saving; the quick list shows it.
      await page.getByLabel(/^เพิ่มหัวข้องาน/).fill(`  ${name.toUpperCase()} `);
      await expect(page.getByTestId("preset-problem")).toHaveText("มีหัวข้องานนี้แล้ว");
      await expect(page.getByTestId("preset-suggestions")).toContainText(name);
      await expect(page.getByRole("button", { name: "เพิ่ม", exact: true })).toBeDisabled();
      await page.getByLabel(/^เพิ่มหัวข้องาน/).fill("");

      await page.getByRole("button", { name: `เลื่อน ${name} ขึ้น` }).click();
      await expect(shared.locator("li").last()).not.toHaveAttribute("data-preset", name);

      await page.getByRole("button", { name: `แก้ชื่อ ${name}` }).click();
      await page.getByRole("dialog").getByLabel("หัวข้องาน").fill(`${name}_ใหม่`);
      await page.getByRole("dialog").getByRole("button", { name: "บันทึก" }).click();
      await expect(shared.locator(`li[data-preset="${name}_ใหม่"]`)).toHaveCount(1);

      // A task uses it; removing the preset leaves the task as "ไม่ระบุ", nothing else changes.
      const { data: preset } = await service().from("task_title_presets").select("id").eq("name", `${name}_ใหม่`).single();
      const [task] = await seedTasks(user.id, [{ title: "งานที่ใช้หัวข้อ", status: "short_term" }]);
      await service().from("tasks").update({ title_preset_id: preset!.id }).eq("id", task.id);
      const before = (await tasksOf(user.id))[0]!;
      await gotoReady(page, "/task-titles");
      await expect(shared.locator(`li[data-preset="${name}_ใหม่"]`).getByTestId("preset-usage")).toContainText("ใช้อยู่ 1 งาน");
      await page.getByRole("button", { name: `ลบ ${name}_ใหม่` }).click();
      await expect(page.getByRole("dialog")).toContainText('งาน 1 งานที่ใช้หัวข้อนี้จะกลายเป็น "ไม่ระบุ"');
      await page.getByRole("dialog").getByRole("button", { name: "ลบหัวข้อ" }).click();
      await expect(shared.locator(`li[data-preset^="${name}"]`)).toHaveCount(0);
      const after = (await tasksOf(user.id))[0]!;
      expect(after).toMatchObject({ title: before.title, version: before.version, updated_at: before.updated_at, title_preset_id: null });
    } finally {
      await service().from("task_title_presets").delete().like("name", `${name}%`);
    }
  });

  test("a user picks a preset; the title is not copied, the card and filter show it, new tasks are due today", async ({
    page,
    makeUser,
  }) => {
    test.slow();
    const user = await makeUser();
    const preset = await sharedPreset();
    const category = await firstCategory();
    await loginAs(page, user);

    await page.getByRole("button", { name: "เพิ่มงานใน งานค้างระยะสั้น" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("วันกำหนดเสร็จ")).toHaveValue(today());
    await presetSelect(page).selectOption(preset.id);
    await expect(dialog.getByLabel("ชื่องาน")).toHaveValue(""); // BR-63: not copied
    await dialog.getByLabel("ชื่องาน").fill("รับข้อสอบ 226131 อ.ทดสอบ");
    await dialog.getByLabel("หมวดหมู่").selectOption(category.id);
    await dialog.getByRole("button", { name: "เพิ่มงาน" }).click();

    // Typing a title without a preset still works.
    await page.getByRole("button", { name: "เพิ่มงานใน งานค้างระยะสั้น" }).click();
    await page.getByRole("dialog").getByLabel("ชื่องาน").fill("งานพิมพ์เอง");
    await page.getByRole("dialog").getByLabel("หมวดหมู่").selectOption(category.id);
    await page.getByRole("dialog").getByRole("button", { name: "เพิ่มงาน" }).click();

    const card = cardByTitle(page, "รับข้อสอบ 226131 อ.ทดสอบ");
    await expect(card.getByTestId("task-preset")).toHaveText(preset.name);
    await expect(card.getByTestId("task-due-state")).toHaveText("ครบกำหนดวันนี้");
    await expect(cardByTitle(page, "งานพิมพ์เอง").getByTestId("task-preset")).toHaveCount(0);

    await page.getByRole("button", { name: "บันทึก", exact: true }).click();
    await expect(unsavedCount(page)).toHaveText("บันทึกแล้ว");
    const saved = await tasksOf(user.id);
    expect(saved.find((t) => t.title === "รับข้อสอบ 226131 อ.ทดสอบ")?.title_preset_id).toBe(preset.id);
    expect(saved.find((t) => t.title === "งานพิมพ์เอง")?.title_preset_id).toBeNull();

    // After reload the dialog still shows it; the filter narrows the board.
    await gotoReady(page, "/board");
    await card.getByRole("button", { name: /ตัวเลือกงาน/ }).click();
    await page.getByRole("menuitem", { name: "แก้ไข" }).click();
    await expect(presetSelect(page)).toHaveValue(preset.id);
    await page.keyboard.press("Escape");
    await page.getByLabel("กรองตามหัวข้องาน").selectOption(preset.id);
    await expect(cardByTitle(page, "งานพิมพ์เอง")).toHaveCount(0);
    await page.getByLabel("กรองตามหัวข้องาน").selectOption("none");
    await expect(cardByTitle(page, "งานพิมพ์เอง")).toHaveCount(1);
    await expect(card).toHaveCount(0);

    // Long-term work has no default due date.
    await page.getByLabel("กรองตามหัวข้องาน").selectOption("");
    await page.getByRole("button", { name: "เพิ่มงานใน งานระยะยาว (ภายในปี)" }).click();
    await expect(page.getByRole("dialog").getByLabel("วันกำหนดเสร็จ")).toHaveValue("");
  });

  test("a unit head adds a preset for the unit; only that unit sees it", async ({ page, browser, makeUser }) => {
    test.slow();
    const head = await makeUser({ role: "head", unitId: "planning" });
    const member = await makeUser({ unitId: "planning" });
    const outsider = await makeUser({ unitId: "digital_skills" });
    const name = `e2e_แผน_${Date.now()}`;
    try {
      await loginAs(page, head);
      await gotoReady(page, "/team");
      await page.getByRole("link", { name: "หัวข้องาน" }).click();
      await expect(page).toHaveURL(/\/task-titles$/);
      // The shared list is read only for a head; no unit picker.
      await expect(page.getByTestId("preset-scope-shared")).toContainText("ดูอย่างเดียว");
      await expect(page.getByLabel("เพิ่มใน")).toHaveCount(0);
      await page.getByLabel(/^เพิ่มหัวข้องาน/).fill(name);
      await page.getByRole("button", { name: "เพิ่ม", exact: true }).click();
      await expect(page.getByTestId("preset-scope-planning").locator(`li[data-preset="${name}"]`)).toHaveCount(1);

      const memberPage = await (await browser.newContext()).newPage();
      await loginAs(memberPage, member);
      await memberPage.getByRole("button", { name: "เพิ่มงานใน งานค้างระยะสั้น" }).click();
      await expect(presetSelect(memberPage).locator("option", { hasText: name })).toHaveCount(1);
      await memberPage.close();

      const outsiderPage = await (await browser.newContext()).newPage();
      await loginAs(outsiderPage, outsider);
      await outsiderPage.getByRole("button", { name: "เพิ่มงานใน งานค้างระยะสั้น" }).click();
      await expect(presetSelect(outsiderPage).locator("option", { hasText: name })).toHaveCount(0);
      await outsiderPage.close();

      // Normal users have no presets page.
      const userPage = await (await browser.newContext()).newPage();
      await loginAs(userPage, member);
      await gotoReady(userPage, "/task-titles");
      await expect(userPage).toHaveURL(/\/board$/);
      await userPage.close();
    } finally {
      await service().from("task_title_presets").delete().like("name", `${name}%`);
    }
  });
});
