// FR-38: a new notification arrived through Realtime. The bell announces it on window so pages
// that list the same data (e.g. /reviews) can reload; nothing else is shared.
export const NOTIFICATION_EVENT = "kanban:notification";
export type NotificationEventDetail = { kind: string };

/** Kinds that change the reviewer's list on /reviews. */
export const REVIEW_LIST_KINDS: readonly string[] = ["review_requested", "review_withdrawn"];
