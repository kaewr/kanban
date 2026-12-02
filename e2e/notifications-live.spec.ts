// FR-38 / BR-72: notifications arrive at once through Supabase Realtime (no reload), with a toast;
// /reviews reloads its list; nobody else receives them (RLS).
import type { Page } from "@playwright/test";
import { expect, gotoReady, loginAs, test } from "./fixtures";
import { seedTasks } from "./support/tasks";
import { signedInClient, type TestUser } from "./support/users";
import type { Tables } from "../src/types/database";

/** The owner asks `reviewer` to review `task` (the same save the board sends). */
async function requestReview(owner: TestUser, task: Tables<"tasks">, reviewer: TestUser) {
  const now = new Date().toISOString();
  const client = await signedInClient(owner);
  const { error } = await client.rpc("save_board_changes", {
    p_changes: {
      tasks: [{
        op: "update", id: task.id, version: task.version, owner_id: task.owner_id, title: task.title,
        description: null, status: "review", category_id: task.category_id, priority: task.priority,
        year: task.year, due_date: null, progress: null, position: task.position, started_at: task.started_at,
        completed_at: null, reviewer_id: reviewer.id, duration_minutes: null,
        moves: [{ from: task.status, to: "review", moved_at: now }],
      }],
    },
  });
  expect(error).toBeNull();
}

async function openLive(page: Page, user: TestUser, path: string) {
  await loginAs(page, user);
  await gotoReady(page, path);
  // Subscribed before anything is sent, so nothing is missed.
  await expect(page.getByTestId("notification-bell")).toHaveAttribute("data-live", "on", { timeout: 15_000 });
}

test("a review request shows up at once for the reviewer only", async ({ browser, makeUser }) => {
  test.slow();
  const owner = await makeUser();
  const reviewer = await makeUser();
  const bystander = await makeUser();
  const now = new Date().toISOString();
  const [first, second] = await seedTasks(owner.id, [
    { title: "แจ้งทันทีบนบอร์ด", status: "in_progress", startedAt: now },
    { title: "แจ้งทันทีหน้าตรวจงาน", status: "in_progress", startedAt: now },
  ]);

  const reviewerPage = await browser.newPage();
  const bystanderPage = await browser.newPage();
  await openLive(reviewerPage, reviewer, "/board");
  await openLive(bystanderPage, bystander, "/board");

  await requestReview(owner, first, reviewer);
  // No reload: the bell count and a toast appear by themselves.
  await expect(reviewerPage.getByTestId("notification-count")).toHaveText("1", { timeout: 15_000 });
  const toast = reviewerPage.locator("[data-sonner-toast]").filter({ hasText: `${owner.displayName} ขอให้คุณตรวจงาน` });
  await expect(toast).toBeVisible();
  await expect(toast).toContainText("แจ้งทันทีบนบอร์ด");
  await toast.getByRole("button", { name: "เปิด" }).click();
  await expect(reviewerPage).toHaveURL(/\/reviews$/);
  await expect(reviewerPage.locator('li[data-review-title="แจ้งทันทีบนบอร์ด"]')).toBeVisible();

  // On /reviews the list reloads by itself when the next request arrives.
  await expect(reviewerPage.getByTestId("notification-bell")).toHaveAttribute("data-live", "on", { timeout: 15_000 });
  await requestReview(owner, second, reviewer);
  await expect(reviewerPage.locator('li[data-review-title="แจ้งทันทีหน้าตรวจงาน"]')).toBeVisible({ timeout: 15_000 });

  // Someone else with the app open receives nothing.
  await expect(bystanderPage.getByTestId("notification-count")).toHaveCount(0);
  await expect(bystanderPage.locator("[data-sonner-toast]")).toHaveCount(0);

  await reviewerPage.close();
  await bystanderPage.close();
});
