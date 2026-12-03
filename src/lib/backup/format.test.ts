import { describe, expect, it } from "vitest";
import {
  BACKUP_ALERT_BYTES,
  BACKUP_TABLES,
  BACKUP_WARN_BYTES,
  RESTORE_PART_MAX_BYTES,
  backupFileName,
  backupSizeLevel,
  checkBackup,
  estimateBackupBytes,
  mergeReports,
  splitBackup,
  type BackupCounts,
  type RestoreReport,
} from "./format";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const valid = {
  format: "kanban-backup",
  version: 1,
  created_at: "2026-11-22T08:00:00Z",
  data: {
    profiles: [{ id: id(1), username: "u_1", display_name: "ก" }],
    categories: [{ id: id(2), name: "งานประจำ" }],
    tasks: [{ id: id(3), owner_id: id(1), title: "งาน", status: "done", category_id: id(2), year: 2570 }],
    task_history: [{ task_id: id(3), to_status: "done", changed_by: id(1), changed_at: "2026-11-22T08:00:00Z" }],
    leaves: [{ id: id(4), owner_id: id(1), leave_type: "sick", start_date: "2026-11-23", end_date: "2026-11-23", created_by: id(1) }],
    app_settings: { fiscal_start_month: 10 },
  },
};

describe("checkBackup", () => {
  it("accepts a valid file and counts rows", () => {
    const result = checkBackup(valid);
    expect(result).toMatchObject({ ok: true, counts: { profiles: 1, categories: 1, tasks: 1, task_history: 1, leaves: 1 } });
  });

  it("accepts older files made before holidays existed", () => {
    const result = checkBackup(valid);
    expect(result).toMatchObject({ ok: true, counts: { holidays: 0, task_title_presets: 0 } });
    if (result.ok) expect(result.backup.data.holidays).toEqual([]);
    const withHoliday = { ...valid, data: { ...valid.data, holidays: [{ holiday_date: "2026-12-05", name: "วันพ่อ" }] } };
    expect(checkBackup(withHoliday)).toMatchObject({ ok: true, counts: { holidays: 1 } });
    const badHoliday = { ...valid, data: { ...valid.data, holidays: [{ holiday_date: "2026-12-05", name: "" }] } };
    expect(checkBackup(badHoliday).ok).toBe(false);
  });

  it("rejects other files, other versions and broken rows", () => {
    expect(checkBackup({ hello: 1 })).toEqual({ ok: false, error: "ไฟล์นี้ไม่ใช่ไฟล์ backup ของระบบ" });
    expect(checkBackup({ ...valid, version: 2 }).ok).toBe(false);
    expect(checkBackup({ ...valid, data: { ...valid.data, tasks: "x" } }).ok).toBe(false);
    const badId = { ...valid, data: { ...valid.data, leaves: [{ ...valid.data.leaves[0], owner_id: "nope" }] } };
    expect(checkBackup(badId)).toMatchObject({ ok: false, error: expect.stringContaining("owner_id") });
    const missing = { ...valid, data: { ...valid.data, tasks: [{ ...valid.data.tasks[0], title: "" }] } };
    expect(checkBackup(missing)).toMatchObject({ ok: false, error: expect.stringContaining("title") });
  });
});

describe("backupFileName", () => {
  it("uses the Buddhist Era and Bangkok time", () => {
    expect(backupFileName(new Date("2026-11-22T08:30:00Z"))).toBe("kanban-backup-2569-11-22-1530.json");
  });
});

describe("splitBackup (v1.12.0)", () => {
  const big = (n: number) => {
    const tasks = Array.from({ length: n }, (_, i) => ({
      id: id(1000 + i), owner_id: id(1), title: `งาน ${i}`, status: "done", category_id: id(2), year: 2570,
      description: "รายละเอียด ".repeat(20),
    }));
    const history = tasks.flatMap((t) => [
      { task_id: t.id, to_status: "in_progress", changed_by: id(1), changed_at: "2026-11-22T08:00:00Z" },
      { task_id: t.id, to_status: "done", changed_by: id(1), changed_at: "2026-11-22T09:00:00Z" },
    ]);
    const check = checkBackup({ ...valid, data: { ...valid.data, tasks, task_history: history } });
    if (!check.ok) throw new Error(check.error);
    return check.backup;
  };

  it("keeps every row exactly once, in dependency order, each part well under the request cap", () => {
    const backup = big(1_234);
    const parts = splitBackup(backup);
    const total = (table: (typeof BACKUP_TABLES)[number]) =>
      parts.filter((p) => p.counts.includes(table)).reduce((n, p) => n + p.backup.data[table].length, 0);
    for (const table of BACKUP_TABLES) expect(total(table)).toBe(backup.data[table].length);

    // Reference tables first; every task part carries categories and presets for name mapping.
    expect(parts[0].counts).toEqual(["profiles", "categories", "task_title_presets", "holidays"]);
    expect(parts[0].backup.data.app_settings).toEqual(backup.data.app_settings);
    const firstHistory = parts.findIndex((p) => p.counts.includes("task_history"));
    const lastTasks = parts.map((p) => p.counts.includes("tasks")).lastIndexOf(true);
    expect(lastTasks).toBeLessThan(firstHistory);
    for (const p of parts.filter((p) => p.counts.includes("tasks"))) {
      expect(p.backup.data.categories).toEqual(backup.data.categories);
      expect(p.backup.data.tasks.length).toBeLessThanOrEqual(500);
    }
    for (const p of parts) {
      expect(new TextEncoder().encode(JSON.stringify(p.backup)).length).toBeLessThan(RESTORE_PART_MAX_BYTES / 2);
      expect(checkBackup(p.backup).ok).toBe(true); // each part is a valid backup on its own
    }
  });

  it("a small file is one reference part plus one part per table with rows", () => {
    const parts = splitBackup(big(3));
    expect(parts.map((p) => p.counts)).toEqual([
      ["profiles", "categories", "task_title_presets", "holidays"],
      ["tasks"],
      ["task_history"],
      ["leaves"],
    ]);
  });
});

describe("mergeReports (v1.12.0)", () => {
  const report = (over: Partial<Record<string, number>>, extra: Partial<RestoreReport> = {}): RestoreReport => ({
    ...(Object.fromEntries(BACKUP_TABLES.map((t) => [t, { inserted: over[t] ?? 0, skipped: 1, failed: 0 }])) as Record<
      (typeof BACKUP_TABLES)[number],
      { inserted: number; skipped: number; failed: number }
    >),
    settings: { current_fiscal_start_month: 10, backup_fiscal_start_month: 10, same: true },
    errors: [],
    accountsCreated: 0,
    ...extra,
  });

  it("counts each table only from the parts that carry it", () => {
    const checked = checkBackup(valid);
    if (!checked.ok) throw new Error(checked.error);
    const parts = splitBackup(checked.backup);
    const merged = mergeReports([
      { part: parts[0], report: report({ profiles: 1, categories: 1 }, { accountsCreated: 1, errors: ["ก"] }) },
      // A task part repeats categories (reported as skipped): not counted again.
      { part: parts[1], report: report({ tasks: 1 }, { errors: ["ข"] }) },
    ]);
    expect(merged.profiles).toEqual({ inserted: 1, skipped: 1, failed: 0 });
    expect(merged.categories).toEqual({ inserted: 1, skipped: 1, failed: 0 });
    expect(merged.tasks).toEqual({ inserted: 1, skipped: 1, failed: 0 });
    expect(merged.task_history).toEqual({ inserted: 0, skipped: 0, failed: 0 });
    expect(merged.errors).toEqual(["ก", "ข"]);
    expect(merged.accountsCreated).toBe(1);
  });
});

describe("backup size estimate (v1.12.0)", () => {
  const counts = (tasks: number): BackupCounts => ({
    profiles: 28, categories: 5, tasks, task_history: tasks * 2, leaves: 12, holidays: 23, task_title_presets: 16, task_reviews: 16,
  });

  it("estimates close to a real file (477 tasks were 716 KB unindented)", () => {
    const bytes = estimateBackupBytes({ ...counts(477), task_history: 942 });
    expect(bytes).toBeGreaterThan(650_000);
    expect(bytes).toBeLessThan(780_000);
  });

  it("warns from 30 MB and alerts from 50 MB", () => {
    expect(backupSizeLevel(BACKUP_WARN_BYTES - 1)).toBe("ok");
    expect(backupSizeLevel(BACKUP_WARN_BYTES)).toBe("warn");
    expect(backupSizeLevel(BACKUP_ALERT_BYTES)).toBe("alert");
    // A year of work (~20,000 tasks, ~29 MB) is still fine; ~25,000 tasks crosses 30 MB.
    expect(backupSizeLevel(estimateBackupBytes(counts(20_000)))).toBe("ok");
    expect(backupSizeLevel(estimateBackupBytes(counts(25_000)))).toBe("warn");
  });
});
