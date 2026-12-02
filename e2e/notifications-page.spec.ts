// FR-39 / BR-73: the bell shows the latest 15 and reads only those; /notifications lists every
// notification (30 per page) and reads the ones it shows.
import { expect, gotoReady, loginAs, test } from "./fixtures";
import { service, signedInClient, type TestUser } from "./support/users";

/** `count` unread notifications for `user`, newest last ("แจ้งเตือน 1" is the oldest). */
async function seedNotifications(user: TestUser, actor: TestUser, count: number) {
  const start = Date.now() - count * 60_000;
  const rows = Array.from({ length: count }, (_, i) => ({
    user_id: user.id,
    kind: "review_requested",
    actor_id: actor.id,
    task_title: `แจ้งเตือน ${i + 1}`,
    created_at: new Date(start + i * 60_000).toISOString(),
  }));
  const { error } = await service().from("notifications").insert(rows);
  if (error) throw new Error(error.message);
}

async function unreadOf(user: TestUser) {
  const { count } = await service()
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .is("read_at", null);
  return count;
}

test("the bell reads only what it shows and links to every notification", async ({ page, makeUser }) => {
  test.slow();
  const user = await makeUser();
  const actor = await makeUser();
  await seedNotifications(user, actor, 20);
  await loginAs(page, user);

  await expect(page.getByTestId("notification-count")).toHaveText("9+");
  await page.getByTestId("notification-bell").click();
  await expect(page.getByTestId("notification-item")).toHaveCount(15);
  await expect(page.getByTestId("notification-item").first()).toContainText("แจ้งเตือน 20");
  await expect(page.getByTestId("notification-hidden-unread")).toHaveText("และอีก 5 รายการที่ยังไม่อ่าน");
  await expect.poll(() => unreadOf(user)).toBe(5); // only the 15 shown were read

  await page.getByRole("menuitem", { name: "ดูทั้งหมด" }).click();
  await expect(page).toHaveURL(/\/notifications$/);
  await expect(page.getByTestId("notifications-row")).toHaveCount(20);
  await expect(page.getByTestId("notifications-total")).toContainText("ทั้งหมด 20 รายการ");
  // The 5 older ones are marked read once shown, and the bell count goes away.
  await expect.poll(() => unreadOf(user)).toBe(0);
  await expect(page.getByTestId("notification-count")).toHaveCount(0);
});

test("pages of 30, and 'อ่านทั้งหมด' reads everything", async ({ page, makeUser }) => {
  test.slow();
  const user = await makeUser();
  const actor = await makeUser();
  await seedNotifications(user, actor, 35);
  await loginAs(page, user);

  await gotoReady(page, "/notifications");
  await expect(page.getByTestId("notifications-row")).toHaveCount(30);
  await expect(page.getByTestId("notifications-page")).toHaveText("หน้า 1 / 2");
  await expect(page.getByTestId("notifications-row").first()).toContainText("แจ้งเตือน 35");
  // Page 1 read only its 30.
  await expect.poll(() => unreadOf(user)).toBe(5);

  await page.getByRole("link", { name: "เก่ากว่า" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByTestId("notifications-row")).toHaveCount(5);
  await expect(page.getByTestId("notifications-row").last()).toContainText("แจ้งเตือน 1");

  // New unread ones -> "อ่านทั้งหมด" clears every one of them.
  await seedNotifications(user, actor, 3);
  await page.getByRole("button", { name: "ทำเครื่องหมายว่าอ่านทั้งหมด" }).click();
  await expect.poll(() => unreadOf(user)).toBe(0);
});

test("nobody can mark or read someone else's notifications", async ({ makeUser }) => {
  const owner = await makeUser();
  const other = await makeUser();
  await seedNotifications(owner, other, 2);
  const client = await signedInClient(other);
  const { data: seen } = await client.from("notifications").select("id").eq("user_id", owner.id);
  expect(seen).toEqual([]);
  const { data: rows } = await service().from("notifications").select("id").eq("user_id", owner.id);
  await client.from("notifications").update({ read_at: new Date().toISOString() }).in("id", (rows ?? []).map((r) => r.id));
  expect(await unreadOf(owner)).toBe(2);
});
