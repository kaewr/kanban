import { describe, expect, it } from "vitest";
import { firstRecentDay, isArchiveLocked, isArchivedDone } from "./archive";

describe("archive (FR-36)", () => {
  const today = "2026-12-02";

  it("keeps the last 7 days (today included) on the board", () => {
    expect(firstRecentDay(today)).toBe("2026-11-26");
  });

  it("archives done tasks finished before the window, by Bangkok date", () => {
    const done = (completedAt: string | null) => ({ status: "done" as const, completedAt });
    expect(isArchivedDone(done("2026-12-02T03:00:00Z"), today)).toBe(false);
    // 26 Nov 00:30 Bangkok = 25 Nov 17:30 UTC: still recent.
    expect(isArchivedDone(done("2026-11-25T17:30:00Z"), today)).toBe(false);
    // 25 Nov 23:30 Bangkok: archived.
    expect(isArchivedDone(done("2026-11-25T16:30:00Z"), today)).toBe(true);
    expect(isArchivedDone(done(null), today)).toBe(true);
  });

  it("never archives other columns", () => {
    expect(isArchivedDone({ status: "in_progress", completedAt: null }, today)).toBe(false);
  });

  it("handles month and year boundaries", () => {
    expect(firstRecentDay("2027-01-03")).toBe("2026-12-28");
  });
});

describe("isArchiveLocked (BR-74)", () => {
  const today = "2026-12-02";
  const old = { status: "done" as const, completedAt: "2026-11-01T03:00:00Z", isNew: false };

  it("locks archived work for non-admins only", () => {
    expect(isArchiveLocked(old, today, false)).toBe(true);
    expect(isArchiveLocked(old, today, true)).toBe(false);
  });

  it("never locks recent, unsaved or unfinished work", () => {
    expect(isArchiveLocked({ ...old, completedAt: "2026-12-01T03:00:00Z" }, today, false)).toBe(false);
    expect(isArchiveLocked({ ...old, isNew: true }, today, false)).toBe(false);
    expect(isArchiveLocked({ ...old, status: "in_progress" as const }, today, false)).toBe(false);
  });
});
