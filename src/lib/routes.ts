export const ROUTES = {
  login: "/login",
  home: "/board",
  board: "/board",
  dashboard: "/dashboard",
  leave: "/leave",
  admin: "/admin",
  adminUsers: "/admin/users",
  adminCategories: "/admin/categories",
  adminSettings: "/admin/settings",
  adminBackup: "/admin/backup",
  adminHolidays: "/admin/holidays",
  /** BR-64: admins and unit heads (not under /admin, which is admin only). */
  adminTaskTitles: "/task-titles",
  leaveCalendar: "/leave/calendar",
  reviews: "/reviews",
  team: "/team",
  changelog: "/changelog",
  profile: "/profile",
  /** FR-39: every notification, paged. */
  notifications: "/notifications",
  /** FR-36: finished work older than the board's last 7 days. */
  archive: "/archive",
} as const;

export const LOGIN_REASON_INACTIVE = "inactive";
/** BR-59: /profile?reason=… when an admin must change the default password first. */
export const ADMIN_MUST_CHANGE_PASSWORD = "admin-must-change-password";

/**
 * Board URL (FR-11, FR-12). `user` is left out for the viewer's own board.
 * `date` presets the day filter (FR-33, used by "ทีมวันนี้").
 */
export function boardHref({ user, year, date }: { user?: string; year?: number; date?: string }): string {
  const params = new URLSearchParams();
  if (user) params.set("user", user);
  if (year !== undefined) params.set("year", String(year));
  if (date) params.set("date", date);
  const query = params.toString();
  return query ? `${ROUTES.board}?${query}` : ROUTES.board;
}

/** FR-36 archive URL; `user` is left out for the viewer's own archive. */
export function archiveHref({ user, year }: { user?: string; year?: number }): string {
  const params = new URLSearchParams();
  if (user) params.set("user", user);
  if (year !== undefined) params.set("year", String(year));
  const query = params.toString();
  return query ? `${ROUTES.archive}?${query}` : ROUTES.archive;
}

/** Accept only same-origin relative paths to prevent open redirects. */
export function safeNextPath(raw: unknown): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) {
    return ROUTES.home;
  }
  if (raw === ROUTES.login || raw.startsWith(`${ROUTES.login}?`)) {
    return ROUTES.home;
  }
  return raw;
}
