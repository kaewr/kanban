import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDuration } from "@/lib/board/rules";
import { NO_PRESET_LABEL, type PresetRow } from "@/lib/dashboard/summary";
import { cn } from "@/lib/utils";

const days = (v: number | null) => (v === null ? "—" : `${v.toLocaleString("th-TH", { maximumFractionDigits: 1 })} วัน`);

/** FR-32 / BR-65: per-preset numbers of the year under the dashboard filters. */
export function PresetTable({ rows }: { rows: PresetRow[] }) {
  return (
    <div className="overflow-x-auto">
      <Table data-testid="preset-table">
        <TableHeader>
          <TableRow>
            <TableHead>หัวข้องาน</TableHead>
            <TableHead className="text-right">ทั้งหมด</TableHead>
            <TableHead className="text-right">ยังไม่เสร็จ</TableHead>
            <TableHead className="text-right">เสร็จ</TableHead>
            <TableHead className="text-right">เกินกำหนด</TableHead>
            <TableHead className="text-right">Cycle time</TableHead>
            <TableHead className="text-right">เวลาที่ใช้เฉลี่ย</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id ?? "none"} data-preset={r.name ?? NO_PRESET_LABEL}>
              <TableCell>
                <div className={cn("font-medium", r.name === null && "text-muted-foreground")}>
                  {r.name ?? NO_PRESET_LABEL}
                </div>
                {r.name !== null && (
                  <div className="text-xs text-muted-foreground">{r.unitName ?? "หัวข้อกลาง"}</div>
                )}
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums" data-col="total">
                {r.total}
              </TableCell>
              <TableCell className="text-right tabular-nums" data-col="open">
                {r.open}
              </TableCell>
              <TableCell className="text-right tabular-nums" data-col="done">
                {r.done}
              </TableCell>
              <TableCell
                className={cn("text-right tabular-nums", r.overdue > 0 && "font-semibold text-rose-700 dark:text-rose-300")}
                data-col="overdue"
              >
                {r.overdue}
              </TableCell>
              <TableCell className="text-right tabular-nums">{days(r.cycleDaysAvg)}</TableCell>
              <TableCell className="text-right tabular-nums" data-col="minutes">
                {r.minutesAvg === null ? (
                  "—"
                ) : (
                  <>
                    {formatDuration(r.minutesAvg)}
                    <span className="ml-1 text-xs text-muted-foreground">({r.minutesTasks} งาน)</span>
                  </>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
