// FR-38 / BR-72: notifications arrive at once through Supabase Realtime (no reload), with a toast;
// /reviews reloads its list; nobody else receives them (RLS).
import type { Page } from "@playwright/test";
import { expect, gotoReady, loginAs, test } from "./fixtures";
import { seedTasks } from "./support/tasks";
import { service, signedInClient, type TestUser } from "./support/users";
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

// v1.9.1: the bell does not poll while Realtime is connected; when WebSockets are blocked it polls
// every 2 minutes and still shows a toast for what it finds.
const isBellLoad = (request: { method(): string; headers(): Record<string, string> }) =>
  request.method() === "POST" && "next-action" in request.headers();

test("no background polling while Realtime is connected", async ({ page, makeUser }) => {
  test.slow();
  const user = await makeUser();
  await page.clock.install();
  await loginAs(page, user);
  await expect(page.getByTestId("notification-bell")).toHaveAttribute("data-live", "on", { timeout: 15_000 });
  await page.waitForTimeout(1_000); // first load + load on connect are done

  let loads = 0;
  page.on("request", (r) => {
    if (isBellLoad(r)) loads++;
  });
  await page.clock.fastForward("05:00");
  await page.waitForTimeout(2_000);
  expect(loads).toBe(0);
});

test("with WebSockets blocked the bell polls every 2 minutes and shows a toast", async ({ page, makeUser }) => {
  test.slow();
  const owner = await makeUser();
  const user = await makeUser();
  const [task] = await seedTasks(owner.id, [{ title: "แจ้งแบบดึงตามเวลา", status: "review", startedAt: new Date().toISOString() }]);
  // A firewall that drops every WebSocket to Supabase Realtime.
  await page.routeWebSocket(/\/realtime\//, (ws) => ws.close());
  await page.clock.install();
  await loginAs(page, user);
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId("notification-bell")).toHaveAttribute("data-live", "off");

  const { error } = await service()
    .from("notifications")
    .insert({ user_id: user.id, kind: "review_requested", task_id: task.id, actor_id: owner.id, task_title: task.title });
  expect(error).toBeNull();
  await page.waitForTimeout(1_000);
  await expect(page.getByTestId("notification-count")).toHaveCount(0); // not polled yet

  await page.clock.fastForward("02:01");
  await expect(page.getByTestId("notification-count")).toHaveText("1", { timeout: 10_000 });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: `${owner.displayName} ขอให้คุณตรวจงาน` })).toBeVisible();
});
