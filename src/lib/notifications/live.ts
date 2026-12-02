// FR-38: a new notification arrived through Realtime. The bell announces it on window so pages
// that list the same data (e.g. /reviews) can reload; nothing else is shared.
export const NOTIFICATION_EVENT = "kanban:notification";
export type NotificationEventDetail = { kind: string };

/** Kinds that change the reviewer's list on /reviews. */
export const REVIEW_LIST_KINDS: readonly string[] = ["review_requested", "review_withdrawn"];

/** Shown as toasts at most per load (e.g. after a long time away). */
export const MAX_TOASTS = 3;

/**
 * Notifications to announce after a load: unread, not seen in an earlier load, newest MAX_TOASTS,
 * oldest first. `seen` null = first load, which announces nothing (those are not new to the user).
 */
export function freshNotifications<T extends { id: number; read: boolean }>(
  items: readonly T[],
  seen: ReadonlySet<number> | null,
): T[] {
  if (!seen) return [];
  return items
    .filter((n) => !seen.has(n.id) && !n.read)
    .slice(0, MAX_TOASTS)
    .reverse();
}

/** Rows in the bell (BR-56). The rest are on /notifications (FR-39). */
export const BELL_SIZE = 15;

/** /notifications marked rows read: the bell reloads its count. */
export const NOTIFICATIONS_READ_EVENT = "kanban:notifications-read";
