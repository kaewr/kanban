// BR-45/46 Backup file format (version 1) and validation shared by the page and the API.
// No passwords: Supabase stores only hashes and they cannot be exported.

export const BACKUP_FORMAT = "kanban-backup";
export const BACKUP_VERSION = 1;
/** Largest file the browser reads for a restore (the whole file is parsed in memory). */
export const BACKUP_MAX_BYTES = 100 * 1024 * 1024;
/** Largest restore request (a part of the file): Vercel functions take at most 4.5 MB. */
export const RESTORE_PART_MAX_BYTES = 4 * 1024 * 1024;

export const BACKUP_TABLES = ["profiles", "categories", "tasks", "task_history", "leaves", "holidays", "task_title_presets", "task_reviews"] as const;
export type BackupTable = (typeof BACKUP_TABLES)[number];

export const BACKUP_TABLE_LABEL: Record<BackupTable, string> = {
  profiles: "ผู้ใช้",
  categories: "หมวดหมู่",
  tasks: "งาน",
  task_history: "ประวัติการย้ายงาน",
  leaves: "วันลา",
  holidays: "วันหยุด",
  task_title_presets: "หัวข้องาน",
  task_reviews: "คำขอตรวจงาน",
};

type Row = Record<string, unknown>;

export type BackupFile = {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  created_at: string;
  data: Record<BackupTable, Row[]> & { app_settings: { fiscal_start_month: number } | null };
};

export type BackupCounts = Record<BackupTable, number>;

const isObj = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Fields each row must carry for the restore to work.
const REQUIRED: Record<BackupTable, string[]> = {
  profiles: ["id", "username", "display_name"],
  categories: ["id", "name"],
  tasks: ["id", "owner_id", "title", "status", "category_id", "year"],
  task_history: ["task_id", "to_status", "changed_by", "changed_at"],
  leaves: ["id", "owner_id", "leave_type", "start_date", "end_date", "created_by"],
  holidays: ["holiday_date", "name"],
  task_title_presets: ["name"],
  task_reviews: ["id", "task_id", "owner_id", "reviewer_id", "requested_by"],
};
// Tables added after the first backups were made: missing means none.
const OPTIONAL_TABLES: readonly BackupTable[] = ["holidays", "task_title_presets", "task_reviews"];
const UUID_FIELDS = ["id", "owner_id", "category_id", "task_id", "changed_by", "created_by", "reviewer_id", "requested_by"];

export type BackupCheck = { ok: true; backup: BackupFile; counts: BackupCounts } | { ok: false; error: string };

export function checkBackup(raw: unknown): BackupCheck {
  if (!isObj(raw) || raw.format !== BACKUP_FORMAT) {
    return { ok: false, error: "ไฟล์นี้ไม่ใช่ไฟล์ backup ของระบบ" };
  }
  if (raw.version !== BACKUP_VERSION) {
    return { ok: false, error: `ไม่รองรับไฟล์ backup รุ่น ${String(raw.version)}` };
  }
  if (!isObj(raw.data)) return { ok: false, error: "ไฟล์ backup ไม่มีข้อมูล" };

  const counts = {} as BackupCounts;
  const data: Row = { ...raw.data };
  for (const table of BACKUP_TABLES) {
    if (data[table] === undefined && OPTIONAL_TABLES.includes(table)) data[table] = [];
    const rows = data[table];
    if (!Array.isArray(rows)) return { ok: false, error: `ไฟล์ backup ไม่มีข้อมูล${BACKUP_TABLE_LABEL[table]}` };
    for (const [i, row] of rows.entries()) {
      if (!isObj(row)) return { ok: false, error: `ข้อมูล${BACKUP_TABLE_LABEL[table]} แถวที่ ${i + 1} ไม่ถูกต้อง` };
      for (const field of REQUIRED[table]) {
        const value = row[field];
        if (value === undefined || value === null || value === "") {
          return { ok: false, error: `ข้อมูล${BACKUP_TABLE_LABEL[table]} แถวที่ ${i + 1} ไม่มี ${field}` };
        }
        if (UUID_FIELDS.includes(field) && !UUID.test(String(value))) {
          return { ok: false, error: `ข้อมูล${BACKUP_TABLE_LABEL[table]} แถวที่ ${i + 1} มี ${field} ไม่ถูกต้อง` };
        }
      }
    }
    counts[table] = rows.length;
  }
  const settings = data.app_settings;
  if (settings !== null && settings !== undefined && !isObj(settings)) {
    return { ok: false, error: "การตั้งค่าในไฟล์ backup ไม่ถูกต้อง" };
  }
  return { ok: true, backup: { ...raw, data } as unknown as BackupFile, counts };
}

/** e.g. kanban-backup-2569-11-22-1530.json (Buddhist Era, Bangkok time). */
export function backupFileName(now: Date = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Bangkok",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return `kanban-backup-${Number(parts.year) + 543}-${parts.month}-${parts.day}-${parts.hour}${parts.minute}.json`;
}

export type RestoreTableResult = { inserted: number; skipped: number; failed: number };
export type RestoreReport = Record<BackupTable, RestoreTableResult> & {
  settings: { current_fiscal_start_month: number | null; backup_fiscal_start_month: number | null; same: boolean };
  errors: string[];
  accountsCreated: number;
};

// ---------------------------------------------------------------------------
// v1.12.0: restore in parts. The browser splits one backup file into small backup files
// (each valid on its own) and sends them in order; admin_restore() inserts only missing rows,
// so the parts add up to the whole file and sending the same file again is safe.
// ---------------------------------------------------------------------------

/** Rows of the big tables per part, and a byte budget per part (well under the request cap). */
const ROWS_PER_PART = 500;
const PART_TARGET_BYTES = 1024 * 1024;

/** One request: a backup file holding some rows, and the tables whose results it reports. */
export type RestorePart = { backup: BackupFile; counts: BackupTable[] };

function emptyData(): BackupFile["data"] {
  const tables = Object.fromEntries(BACKUP_TABLES.map((t) => [t, [] as Row[]])) as Record<BackupTable, Row[]>;
  return { ...tables, app_settings: null };
}

/** Rows in chunks of at most ROWS_PER_PART rows and about PART_TARGET_BYTES. */
function chunk(rows: Row[]): Row[][] {
  const chunks: Row[][] = [];
  let current: Row[] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = JSON.stringify(row).length;
    if (current.length > 0 && (current.length >= ROWS_PER_PART || bytes + size > PART_TARGET_BYTES)) {
      chunks.push(current);
      current = [];
      bytes = 0;
    }
    current.push(row);
    bytes += size;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * Splits a checked backup into parts, in the order rows depend on each other: people and the
 * small reference tables first, then tasks (file order: a review task comes after the task it
 * reviews), history, leaves and review requests. Parts with tasks carry the categories and
 * presets again, because admin_restore() maps them by name within one call (counted once).
 */
export function splitBackup(backup: BackupFile): RestorePart[] {
  const d = backup.data;
  const part = (data: Partial<BackupFile["data"]>, counts: BackupTable[]): RestorePart => ({
    backup: { ...backup, data: { ...emptyData(), ...data } },
    counts,
  });
  const parts: RestorePart[] = [
    part(
      {
        profiles: d.profiles,
        categories: d.categories,
        task_title_presets: d.task_title_presets,
        holidays: d.holidays,
        app_settings: d.app_settings,
      },
      ["profiles", "categories", "task_title_presets", "holidays"],
    ),
  ];
  for (const rows of chunk(d.tasks)) {
    parts.push(part({ tasks: rows, categories: d.categories, task_title_presets: d.task_title_presets }, ["tasks"]));
  }
  for (const table of ["task_history", "leaves", "task_reviews"] as const) {
    for (const rows of chunk(d[table])) parts.push(part({ [table]: rows }, [table]));
  }
  return parts;
}

/** Adds up the reports of the parts (each table counted only from the parts that carry it). */
export function mergeReports(results: { part: RestorePart; report: RestoreReport }[]): RestoreReport {
  const zero = (): RestoreTableResult => ({ inserted: 0, skipped: 0, failed: 0 });
  const merged = {
    ...(Object.fromEntries(BACKUP_TABLES.map((t) => [t, zero()])) as Record<BackupTable, RestoreTableResult>),
    settings: results[0]?.report.settings ?? { current_fiscal_start_month: null, backup_fiscal_start_month: null, same: true },
    errors: [] as string[],
    accountsCreated: 0,
  };
  for (const { part, report } of results) {
    for (const table of part.counts) {
      merged[table].inserted += report[table].inserted;
      merged[table].skipped += report[table].skipped;
      merged[table].failed += report[table].failed;
    }
    merged.errors.push(...report.errors);
    merged.accountsCreated += report.accountsCreated;
  }
  return merged;
}

// ---------------------------------------------------------------------------
// v1.12.0: backup size warning for admins (estimated from row counts, no file is built).
// ---------------------------------------------------------------------------

/** Average bytes per row in a downloaded file, measured on prod data 3 Dec 2026. */
export const BACKUP_BYTES_PER_ROW: Record<BackupTable, number> = {
  profiles: 340,
  categories: 121,
  tasks: 1059,
  task_history: 194,
  leaves: 447,
  holidays: 132,
  task_title_presets: 185,
  task_reviews: 439,
};

/** Warn from here: plan compressing the file or one file per year (estimate may be ±30 %). */
export const BACKUP_WARN_BYTES = 30 * 1024 * 1024;
/** Act now: getting close to BACKUP_MAX_BYTES, the largest file a restore reads. */
export const BACKUP_ALERT_BYTES = 50 * 1024 * 1024;

export type BackupSizeLevel = "ok" | "warn" | "alert";

export function estimateBackupBytes(counts: BackupCounts): number {
  return BACKUP_TABLES.reduce((sum, t) => sum + counts[t] * BACKUP_BYTES_PER_ROW[t], 0);
}

export function backupSizeLevel(bytes: number): BackupSizeLevel {
  if (bytes >= BACKUP_ALERT_BYTES) return "alert";
  if (bytes >= BACKUP_WARN_BYTES) return "warn";
  return "ok";
}

/** e.g. "0.7 MB", "31.4 MB". */
export function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toLocaleString("th-TH", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} MB`;
}
