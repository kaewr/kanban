// Test-user management with the service role (Node side only).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../src/types/database";
import { randomBytes, randomUUID } from "node:crypto";

export const E2E_PREFIX = "e2e_";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing env ${name} (check .env.local)`);
  return value;
}

let serviceClient: SupabaseClient<Database> | null = null;

export function service(): SupabaseClient<Database> {
  serviceClient ??= createClient<Database>(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  return serviceClient;
}

export function defaultPassword(): string {
  return requireEnv("DEFAULT_PASSWORD");
}

export function randomTestUsername(): string {
  return `${E2E_PREFIX}${randomBytes(5).toString("hex")}`;
}

/** Unique display name for accounts created through the UI (cleaned up by name). */
export function randomTestDisplayName(): string {
  return `ทดสอบ ${E2E_PREFIX}${randomBytes(5).toString("hex")}`;
}

export type TestUser = {
  id: string;
  username: string;
  password: string;
  displayName: string;
};

export type TestUserOptions = {
  role?: "user" | "head" | "admin";
  unitId?: string | null;
  position?: string | null;
  /** true = fresh account on DEFAULT_PASSWORD, forced to change it (FR-02). */
  mustChangePassword?: boolean;
};

export async function createTestUser(opts: TestUserOptions = {}): Promise<TestUser> {
  const role = opts.role ?? "user";
  const mustChange = opts.mustChangePassword ?? false;
  const username = randomTestUsername();
  const password = mustChange ? defaultPassword() : `pw-${randomUUID()}`;
  const displayName = `ทดสอบ ${username.slice(E2E_PREFIX.length)}`;

  const created = await service().auth.admin.createUser({
    email: `${username}@kanban.local`,
    password,
    email_confirm: true,
  });
  if (created.error) throw new Error(`createUser ${username}: ${created.error.message}`);
  const id = created.data.user.id;

  const inserted = await service().from("profiles").insert({
    id,
    username,
    display_name: displayName,
    role,
    must_change_password: mustChange,
    unit_id: opts.unitId === undefined ? "academic" : opts.unitId,
    position: opts.position ?? null,
  });
  if (inserted.error) throw new Error(`insert profile ${username}: ${inserted.error.message}`);

  return { id, username, password, displayName };
}

export async function setActive(userId: string, isActive: boolean): Promise<void> {
  const { error } = await service()
    .from("profiles")
    .update({ is_active: isActive })
    .eq("id", userId);
  if (error) throw new Error(`setActive: ${error.message}`);
}

export async function deleteTestUser(userId: string): Promise<void> {
  // Demote first so deleting never trips BR-27; tasks/history are cleaned before profile.
  await service().from("profiles").update({ role: "user" }).eq("id", userId);
  // Paged and deleted in batches: a user may have more tasks than one API response (1000 rows)
  // or than fits in one request URL (v1.12.0 tests create 1,200).
  const taskIds: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await service().from("tasks").select("id").eq("owner_id", userId).order("id").range(from, from + 999);
    taskIds.push(...(data ?? []).map((t) => t.id));
    if (!data || data.length < 1000) break;
  }
  const batches = Array.from({ length: Math.ceil(taskIds.length / 200) }, (_, i) => taskIds.slice(i * 200, i * 200 + 200));
  await service().from("leaves").delete().or(`owner_id.eq.${userId},created_by.eq.${userId}`);
  // BR-53..56: notifications -> review requests -> reviewer on other people's tasks.
  const reviewFilter = `owner_id.eq.${userId},reviewer_id.eq.${userId},requested_by.eq.${userId},decided_by.eq.${userId}`;
  const { data: reviews } = await service().from("task_reviews").select("id").or(reviewFilter);
  const reviewIds = (reviews ?? []).map((r) => r.id);
  await service().from("notifications").delete().or(`user_id.eq.${userId},actor_id.eq.${userId}`);
  if (reviewIds.length > 0) await service().from("notifications").delete().in("review_id", reviewIds);
  for (const batch of batches) await service().from("notifications").delete().in("task_id", batch);
  await service().from("task_reviews").delete().or(reviewFilter);
  await service().from("tasks").update({ reviewer_id: null }).eq("reviewer_id", userId);
  await service().from("task_history").delete().eq("changed_by", userId);
  for (const batch of batches) {
    await service().from("task_history").delete().in("task_id", batch);
    await service().from("tasks").delete().in("id", batch);
  }
  await service().auth.admin.deleteUser(userId);
}

/** Removes every test account (leftovers from crashed runs): e2e_* usernames and e2e_ names. */
export async function deleteAllTestUsers(): Promise<void> {
  const { data } = await service().auth.admin.listUsers({ perPage: 1000 });
  for (const user of data?.users ?? []) {
    if (user.email?.startsWith(E2E_PREFIX)) {
      await deleteTestUser(user.id);
    }
  }
  const { data: named } = await service().from("profiles").select("id").like("display_name", `%${E2E_PREFIX}%`);
  for (const p of named ?? []) await deleteTestUser(p.id);
}

export async function deleteTestUsersByDisplayName(displayName: string): Promise<void> {
  const { data } = await service().from("profiles").select("id").eq("display_name", displayName);
  for (const p of data ?? []) await deleteTestUser(p.id);
}

export async function getProfileByName(displayName: string) {
  const { data, error } = await service()
    .from("profiles")
    .select("id, username, display_name, role, is_active, must_change_password, unit_id, position, year_type")
    .eq("display_name", displayName)
    .maybeSingle();
  if (error) throw new Error(`getProfileByName: ${error.message}`);
  return data;
}

export async function getProfile(username: string) {
  const { data, error } = await service()
    .from("profiles")
    .select("id, username, display_name, role, is_active, must_change_password, unit_id, position, year_type")
    .eq("username", username)
    .maybeSingle();
  if (error) throw new Error(`getProfile: ${error.message}`);
  return data;
}

/** A Supabase client signed in as the user with the publishable key (RLS applies). */
export async function signedInClient(user: { username: string; password: string }): Promise<SupabaseClient<Database>> {
  const client = createClient<Database>(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { error } = await client.auth.signInWithPassword({
    email: `${user.username}@kanban.local`,
    password: user.password,
  });
  if (error) throw new Error(`signedInClient: ${error.message}`);
  return client;
}
