// FR-35: each column can be ordered by when cards arrived (moved in or created); the choice is
// remembered in this browser, and a column ordered by date cannot be reordered by hand.
import { expect, loginAs, test } from "./fixtures";
import { card, cardByTitle, column, mouseDrag, titlesIn } from "./support/board";
import { seedHistory, seedTasks } from "./support/tasks";

test("orders a column by arrival, remembers it and blocks reordering by hand", async ({ page, makeUser }) => {
  test.slow();
  const user = await makeUser();
  // Position order: เก่า, ย้ายมาล่าสุด, กลาง
  const [, moved, middle] = await seedTasks(user.id, [
    { title: "เก่า", status: "in_progress", startedAt: "2026-11-01T02:00:00Z", createdAt: "2026-11-01T02:00:00Z" },
    { title: "ย้ายมาล่าสุด", status: "in_progress", startedAt: "2026-10-01T02:00:00Z", createdAt: "2026-10-01T02:00:00Z" },
    { title: "กลาง", status: "in_progress", startedAt: "2026-11-10T02:00:00Z", createdAt: "2026-11-10T02:00:00Z" },
  ]);
  await seedHistory([
    { taskId: moved.id, from: "short_term", to: "in_progress", by: user.id, at: "2026-11-25T02:00:00Z" },
  ]);
  await loginAs(page, user);
  await expect.poll(() => titlesIn(page, "in_progress")).toEqual(["เก่า", "ย้ายมาล่าสุด", "กลาง"]);

  const sortButton = column(page, "in_progress").getByTestId("column-sort");
  await sortButton.click();
  await page.getByRole("menuitemradio", { name: "ย้ายมา/สร้างล่าสุดก่อน" }).click();
  await expect.poll(() => titlesIn(page, "in_progress")).toEqual(["ย้ายมาล่าสุด", "กลาง", "เก่า"]);
  await expect(sortButton).toHaveAttribute("data-sort", "newest");

  // Remembered after a reload; other columns keep their own order.
  await page.reload();
  await expect.poll(() => titlesIn(page, "in_progress")).toEqual(["ย้ายมาล่าสุด", "กลาง", "เก่า"]);
  await expect(column(page, "short_term").getByTestId("column-sort")).toHaveAttribute("data-sort", "position");

  // Reordering by hand does nothing while ordered by date.
  await mouseDrag(page, card(page, middle.id), cardByTitle(page, "ย้ายมาล่าสุด"), "top");
  await expect.poll(() => titlesIn(page, "in_progress")).toEqual(["ย้ายมาล่าสุด", "กลาง", "เก่า"]);
  await expect(page.getByTestId("unsaved-count")).toHaveText("ไม่มีรายการที่ยังไม่บันทึก");

  await column(page, "in_progress").getByTestId("column-sort").click();
  await page.getByRole("menuitemradio", { name: "ย้ายมา/สร้างเก่าสุดก่อน" }).click();
  await expect.poll(() => titlesIn(page, "in_progress")).toEqual(["เก่า", "กลาง", "ย้ายมาล่าสุด"]);

  await column(page, "in_progress").getByTestId("column-sort").click();
  await page.getByRole("menuitemradio", { name: "ลำดับที่จัดเอง" }).click();
  await expect.poll(() => titlesIn(page, "in_progress")).toEqual(["เก่า", "ย้ายมาล่าสุด", "กลาง"]);
});
