// FR-33 / BR-61, BR-62 "ทีมวันนี้": who recorded work on a day, missing streaks,
// tasks that have not moved, the menu badge, and the board's day filter.
import type { Page } from "@playwright/test";
import { expect, gotoReady, loginAs, test } from "./fixtures";
import { cardByTitle } from "./support/board";
import { seedHistory, seedTasks } from "./support/tasks";
import { service, signedInClient } from "./support/users";

const bangkokToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
const shift = (day: string, delta: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
};

/** The latest working day before today (Mon–Fri, not a public holiday), so the test runs any day. */
async function lastWorkday(): Promise<string> {
  const { data } = await service().from("holidays").select("holiday_date");
  const holidays = new Set((data ?? []).map((h) => h.holiday_date));
  let day = shift(bangkokToday(), -1);
  while ([0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()) || holidays.has(day)) day = shift(day, -1);
  return day;
}

const row = (page: Page, name: string) => page.getByTestId("team-table").locator(`tr[data-person="${name}"]`);

test.describe("FR-33 ทีมวันนี้", () => {
  test("shows recorded / missing / leave for a day, the missing streak and stale tasks", async ({ page, makeUser }) => {
    test.slow();
    const day = await lastWorkday();
    const head = await makeUser({ role: "head", unitId: "planning" });
    const recorded = await makeUser({ unitId: "planning" });
    const missing = await makeUser({ unitId: "planning" });
    const onLeave = await makeUser({ unitId: "planning" });
    const outsider = await makeUser({ unitId: "digital_skills" });
    const db = service();

    // recorded: an edit logged that day. missing: account older than the window, nothing logged.
    await db.from("board_activity").insert({
      owner_id: recorded.id,
      actor_id: recorded.id,
      day,
      changes: 2,
      first_at: `${day}T02:00:00Z`,
      last_at: `${day}T03:15:00Z`,
    });
    await db.from("profiles").update({ created_at: `${shift(day, -20)}T00:00:00Z` }).eq("id", missing.id);
    await db
      .from("leaves")
      .insert({ owner_id: onLeave.id, leave_type: "sick", start_date: day, end_date: day, created_by: onLeave.id });
    const [stale] = await seedTasks(missing.id, [
      { title: "งานที่ไม่ขยับนาน", status: "in_progress", startedAt: `${shift(day, -14)}T02:00:00Z` },
    ]);
    await seedHistory([{ taskId: stale.id, from: "short_term", to: "in_progress", by: missing.id, at: `${shift(day, -14)}T02:00:00Z` }]);

    await loginAs(page, head);
    await gotoReady(page, `/team?date=${day}`);
    await expect(page.getByRole("heading", { name: "ทีมวันนี้" })).toBeVisible();

    await expect(row(page, recorded.displayName)).toHaveAttribute("data-status", "done");
    await expect(row(page, recorded.displayName)).toContainText("บันทึกแล้ว 10:15");
    await expect(row(page, missing.displayName)).toHaveAttribute("data-status", "missing");
    await expect(row(page, missing.displayName).getByTestId("missing-streak")).toContainText(/ไม่ได้บันทึก \d+ วันทำการ/);
    await expect(row(page, missing.displayName).getByTestId("stale-cell")).toContainText("งานที่ไม่ขยับนาน");
    await expect(row(page, missing.displayName).getByTestId("day-strip").locator("li")).toHaveCount(5);
    await expect(row(page, onLeave.displayName)).toHaveAttribute("data-status", "leave");
    await expect(row(page, onLeave.displayName)).toContainText("ลาป่วย");
    await expect(row(page, outsider.displayName)).toHaveCount(0);

    // "ดูบอร์ด" opens the member's board with that day's filter set.
    await row(page, recorded.displayName).getByRole("link", { name: `ดูบอร์ดของ ${recorded.displayName}` }).click();
    await expect(page).toHaveURL(new RegExp(`/board\\?user=${recorded.username}&year=\\d{4}&date=${day}$`));
    await expect(page.getByLabel("กรองตามวันที่มีความเคลื่อนไหว")).toHaveValue(day);
  });

  test("menu badge counts people who have not recorded today and drops when they do", async ({ page, makeUser }) => {
    const head = await makeUser({ role: "head", unitId: "digital_skills" });
    const member = await makeUser({ unitId: "digital_skills" });
    const [task] = await seedTasks(member.id, [{ title: "งานวันนี้", status: "short_term" }]);
    const { data } = await service().rpc("team_day_status", { p_date: bangkokToday() });
    test.skip((data as { workday?: boolean } | null)?.workday !== true, "today is not a working day");

    await loginAs(page, head);
    const badge = page.getByTestId("nav-badge-team");
    const before = Number(await badge.textContent().then((t) => t?.match(/\d+/)?.[0] ?? "0"));
    expect(before).toBeGreaterThanOrEqual(2); // the head and the member, at least

    const client = await signedInClient(member);
    await client.from("tasks").update({ priority: 1 }).eq("id", task.id);
    await gotoReady(page, "/team");
    await expect(page.locator(`tr[data-person="${member.displayName}"]`)).toHaveAttribute("data-status", "done");
    // Other tests add and remove people in parallel, so only the direction is stable here;
    // the exact count equals the team page's "missing" rows (checked in test-rls).
    const after = Number(await badge.textContent().then((t) => t?.match(/\d+/)?.[0] ?? "0"));
    expect(after).toBeLessThan(before + 1);
  });

  test("normal users have no team page", async ({ page, makeUser }) => {
    const user = await makeUser();
    await loginAs(page, user);
    await expect(page.getByRole("navigation").getByRole("link", { name: /ทีมวันนี้/ })).toHaveCount(0);
    await gotoReady(page, "/team");
    await expect(page).toHaveURL(/\/board$/);
  });
});

test.describe("FR-33 day filter on the board", () => {
  test("shows only cards created, moved, finished or changed on the chosen day", async ({ page, makeUser }) => {
    const user = await makeUser();
    await seedTasks(user.id, [
      { title: "สร้างเมื่อวันที่ 3", status: "short_term", createdAt: "2026-11-03T03:00:00Z" },
      { title: "สร้างเมื่อวันที่ 10", status: "short_term", createdAt: "2026-11-10T03:00:00Z" },
    ]);
    await loginAs(page, user);
    await expect(cardByTitle(page, "สร้างเมื่อวันที่ 3")).toBeVisible();
    await expect(cardByTitle(page, "สร้างเมื่อวันที่ 10")).toBeVisible();
    // Freshly seeded rows were also "changed" today; pick days in the past only.
    await page.getByLabel("กรองตามวันที่มีความเคลื่อนไหว").fill("2026-11-03");
    await expect(cardByTitle(page, "สร้างเมื่อวันที่ 3")).toBeVisible();
    await expect(cardByTitle(page, "สร้างเมื่อวันที่ 10")).toHaveCount(0);
    await expect(page.getByTestId("filter-count")).toHaveText("แสดง 1 จาก 2 งาน");
  });
});
