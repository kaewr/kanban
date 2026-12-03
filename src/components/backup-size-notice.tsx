import { TriangleAlertIcon } from "lucide-react";
import { BACKUP_MAX_BYTES, formatMegabytes } from "@/lib/backup/format";
import type { BackupEstimate } from "@/lib/backup/size";
import { cn } from "@/lib/utils";

const MESSAGE = {
  ok: null,
  warn: "ไฟล์ backup เริ่มใหญ่ ควรวางแผนปรับระบบ backup (บีบอัดไฟล์หรือแยกตามปี) ภายในไม่กี่เดือน",
  alert: "ไฟล์ backup ใกล้เพดานการกู้คืน ควรปรับระบบ backup ก่อนไฟล์ใหญ่เกินเพดาน",
} as const;

/**
 * v1.12.0: estimated backup size against the largest file a restore reads. `compact` (admin home)
 * shows only a warning; the backup page always shows the estimate.
 */
export function BackupSizeNotice({ estimate, compact = false }: { estimate: BackupEstimate | null; compact?: boolean }) {
  if (!estimate || (compact && estimate.level === "ok")) return null;
  const message = MESSAGE[estimate.level];
  const share = Math.min(1, estimate.bytes / BACKUP_MAX_BYTES);
  return (
    <div
      role={message ? "alert" : undefined}
      data-testid="backup-size"
      data-level={estimate.level}
      className={cn(
        "flex flex-col gap-2 rounded-xl p-3 text-sm ring-1",
        estimate.level === "ok" && "bg-card ring-foreground/10",
        estimate.level === "warn" && "bg-amber-50 text-amber-900 ring-amber-300 dark:bg-amber-950/40 dark:text-amber-100 dark:ring-amber-800",
        estimate.level === "alert" && "bg-destructive/10 text-destructive ring-destructive/30",
      )}
    >
      <p className="flex items-start gap-1.5">
        {message && <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />}
        <span>
          ขนาดไฟล์ backup ประมาณ <span className="font-semibold tabular-nums">{formatMegabytes(estimate.bytes)}</span> จากเพดานการกู้คืน{" "}
          {formatMegabytes(BACKUP_MAX_BYTES)}
          {message && <> · {message}</>}
        </span>
      </p>
      <div
        role="progressbar"
        aria-label="ขนาดไฟล์ backup เทียบกับเพดาน"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share * 100)}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn("h-full rounded-full", estimate.level === "ok" ? "bg-primary" : "bg-current")}
          style={{ width: `${Math.max(share * 100, 1)}%` }}
        />
      </div>
    </div>
  );
}
