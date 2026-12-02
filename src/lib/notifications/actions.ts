"use server";

import { getCurrentProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { toItems, type NotificationItem } from "./items";
import { BELL_SIZE } from "./live";

// BR-56: in-app notifications. RLS returns only the caller's rows; the caller may only
// set read_at (column grant).

export type { NotificationItem } from "./items";

/** `hiddenUnread`: unread notifications older than the ones in `items` (FR-39). */
export type NotificationFeed = { unread: number; hiddenUnread: number; items: NotificationItem[] };

const EMPTY: NotificationFeed = { unread: 0, hiddenUnread: 0, items: [] };

export async function loadNotifications(): Promise<NotificationFeed> {
  // Never throws or redirects: the bell polls in the background.
  const profile = await getCurrentProfile();
  if (!profile) return EMPTY;
  const supabase = await createClient();
  const [listRes, unreadRes] = await Promise.all([
    supabase
      .from("notifications")
      .select("id, kind, actor_id, task_title, message, created_at, read_at")
      .eq("user_id", profile.id)
      .order("created_at", { ascending: false })
      .limit(BELL_SIZE),
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", profile.id)
      .is("read_at", null),
  ]);
  if (listRes.error || unreadRes.error) return EMPTY;

  const items = await toItems(listRes.data);
  const unread = unreadRes.count ?? 0;
  return { unread, hiddenUnread: Math.max(0, unread - items.filter((n) => !n.read).length), items };
}

/** FR-39: marks only the given notifications (the ones the person saw) as read. */
export async function markNotificationsRead(ids: number[]): Promise<void> {
  const profile = await getCurrentProfile();
  const clean = ids.filter((id) => Number.isSafeInteger(id)).slice(0, 100);
  if (!profile || clean.length === 0) return;
  const supabase = await createClient();
  await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", profile.id)
    .in("id", clean)
    .is("read_at", null);
}

export async function markAllNotificationsRead(): Promise<void> {
  const profile = await getCurrentProfile();
  if (!profile) return;
  const supabase = await createClient();
  await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", profile.id)
    .is("read_at", null);
}
