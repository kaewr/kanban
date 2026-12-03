// v1.12.0: estimated size of the backup file, for the admin pages. Counts only (no rows are read),
// with the service role so every row is counted like GET /api/admin/backup does. Admin pages only.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { BACKUP_TABLES, backupSizeLevel, estimateBackupBytes, type BackupCounts, type BackupSizeLevel } from "./format";

export type BackupEstimate = { bytes: number; level: BackupSizeLevel };

/** Null when a count fails: the pages then simply show no estimate. */
export async function loadBackupEstimate(): Promise<BackupEstimate | null> {
  const supabase = createAdminClient();
  const results = await Promise.all(
    BACKUP_TABLES.map((table) => supabase.from(table).select("*", { count: "exact", head: true })),
  );
  if (results.some((r) => r.error || r.count === null)) return null;
  const counts = Object.fromEntries(BACKUP_TABLES.map((t, i) => [t, results[i].count ?? 0])) as BackupCounts;
  const bytes = estimateBackupBytes(counts);
  return { bytes, level: backupSizeLevel(bytes) };
}
