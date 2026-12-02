/**
 * FR-10: actions outside the board that leave the page without a link (the header's
 * "ออกจากระบบ") dispatch this cancelable event; the board's UnsavedGuard cancels it while
 * there are unsaved changes and asks first. Not cancelled = no guard on the page = go ahead.
 */
export const LEAVE_REQUEST_EVENT = "kanban:leave-request";
export type LeaveRequestDetail = { proceed: () => void; /** Replaces the usual "kept as a draft" text. */ message?: string };

/** Runs `proceed` now, or after the board's confirmation when it has unsaved changes. */
export function requestLeave(proceed: () => void, message?: string): void {
  const request = new CustomEvent<LeaveRequestDetail>(LEAVE_REQUEST_EVENT, { detail: { proceed, message }, cancelable: true });
  if (window.dispatchEvent(request)) proceed();
}
