"use client";

import { ExternalLinkIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { useMemo, useState } from "react";
import { ConflictDialog } from "@/components/board/conflict-dialog";
import { DeleteTaskDialog } from "@/components/board/delete-task-dialog";
import { usePresetInfo } from "@/components/board/preset-context";
import { TaskDialog, type TaskDialogMode } from "@/components/board/task-dialog";
import { useBoardSave } from "@/components/board/use-board-save";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { isArchiveLocked, isArchivedDone } from "@/lib/board/archive";
import { changedTasks } from "@/lib/board/changes";
import { bangkokDate, formatThaiDateTime } from "@/lib/board/dates";
import { formatDuration } from "@/lib/board/rules";
import type { BoardCategory, BoardTask } from "@/lib/board/types";
import { useBoardStore, useBoardStoreApi } from "@/stores/board-store-provider";

const NO_PRESET = "__none__";
const monthLabel = (month: string) =>
  new Intl.DateTimeFormat("th-TH", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
const monthOf = (t: BoardTask) => (t.completedAt ? bangkokDate(t.completedAt).slice(0, 7) : "");

/**
 * FR-36: archived finished work, searchable and filterable by preset and month (not saved).
 * FR-40 / BR-74: a row opens the task dialog (dates and year locked unless admin); OK or delete
 * saves at once through save_board_changes, like the board's save button.
 */
export function ArchiveTable({
  categories,
  years,
  canEditArchive,
}: {
  categories: BoardCategory[];
  years: number[];
  canEditArchive: boolean;
}) {
  const store = useBoardStoreApi();
  const all = useBoardStore((s) => s.tasks);
  const { nameOf } = usePresetInfo();
  const { status, errorMessage, save, conflicts, reloading, reloadConflicts, dismissConflicts } = useBoardSave();
  const [today] = useState(() => bangkokDate(new Date()));
  const [dialog, setDialog] = useState<TaskDialogMode | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [preset, setPreset] = useState("");
  const [month, setMonth] = useState("");

  const categoryNames = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const tasks = useMemo(
    () =>
      Object.values(all)
        .filter((t) => !t.isDeleted && t.status === "done" && isArchivedDone(t, today))
        .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? "")),
    [all, today],
  );
  const presets = useMemo(
    () =>
      [...new Set(tasks.map((t) => nameOf(t.titlePresetId)).filter((n): n is string => Boolean(n)))].sort((a, b) =>
        a.localeCompare(b, "th"),
      ),
    [tasks, nameOf],
  );
  const months = useMemo(() => [...new Set(tasks.map(monthOf).filter(Boolean))].sort().reverse(), [tasks]);

  const q = query.trim().toLowerCase();
  const shown = tasks.filter((t) => {
    const presetName = nameOf(t.titlePresetId);
    if (q && !t.title.toLowerCase().includes(q) && !(t.description ?? "").toLowerCase().includes(q)) return false;
    if (preset === NO_PRESET && presetName) return false;
    if (preset && preset !== NO_PRESET && presetName !== preset) return false;
    if (month && monthOf(t) !== month) return false;
    return true;
  });

  /** Dialogs closed: save whatever they changed (nothing to do after a cancel). */
  function saveChanges() {
    const { tasks: current, snapshot } = store.getState();
    if (changedTasks(current, snapshot).length > 0) void save();
  }

  const editing = dialog?.kind === "edit" ? all[dialog.taskId] : undefined;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            aria-label="ค้นหางานในคลัง"
            placeholder="ค้นหาชื่องานหรือรายละเอียด"
            className="pl-8"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <NativeSelect aria-label="กรองหัวข้องาน" className="w-auto max-w-56" value={preset} onChange={(e) => setPreset(e.target.value)}>
          <option value="">ทุกหัวข้องาน</option>
          <option value={NO_PRESET}>ไม่ระบุ</option>
          {presets.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect aria-label="กรองเดือนที่เสร็จ" className="w-auto" value={month} onChange={(e) => setMonth(e.target.value)}>
          <option value="">ทุกเดือน</option>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m)}
            </option>
          ))}
        </NativeSelect>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="text-muted-foreground" data-testid="archive-count">
          {shown.length === tasks.length ? `${tasks.length} งาน` : `แสดง ${shown.length} จาก ${tasks.length} งาน`}
        </p>
        <p role="status" aria-live="polite" data-testid="archive-save-status" className="text-muted-foreground">
          {status === "saving" ? "กำลังบันทึก…" : status === "saved" ? "บันทึกแล้ว" : ""}
        </p>
      </div>
      {status === "error" && errorMessage && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMessage}
          <Button size="sm" variant="outline" onClick={() => void save()}>
            ลองบันทึกอีกครั้ง
          </Button>
        </div>
      )}

      {shown.length === 0 ? (
        <p className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">
          {tasks.length === 0 ? "ยังไม่มีงานเสร็จที่เก่ากว่า 7 วันในปีนี้" : "ไม่พบงานที่ตรงกับตัวกรอง"}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table data-testid="archive-table">
            <TableHeader>
              <TableRow>
                <TableHead>งาน</TableHead>
                <TableHead>หัวข้องาน</TableHead>
                <TableHead>เสร็จเมื่อ</TableHead>
                <TableHead className="text-right">ใช้เวลา</TableHead>
                <TableHead>
                  <span className="sr-only">ลิงก์เอกสารและการลบ</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((t) => {
                const presetName = nameOf(t.titlePresetId);
                return (
                  <TableRow
                    key={t.id}
                    data-task-title={t.title}
                    className="cursor-pointer"
                    onClick={() => setDialog({ kind: "edit", taskId: t.id })}
                  >
                    <TableCell className="max-w-80">
                      <button
                        type="button"
                        className="text-left font-medium break-words whitespace-normal hover:underline"
                        aria-label={`ดูและแก้ไขงาน ${t.title}`}
                      >
                        {t.title}
                      </button>
                      {t.description && (
                        <div className="truncate text-xs text-muted-foreground" title={t.description}>
                          {t.description}
                        </div>
                      )}
                      <div className="text-xs text-muted-foreground">{categoryNames.get(t.categoryId) ?? ""}</div>
                    </TableCell>
                    <TableCell className={presetName ? undefined : "text-muted-foreground"}>{presetName ?? "ไม่ระบุ"}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{t.completedAt ? formatThaiDateTime(t.completedAt) : "—"}</TableCell>
                    <TableCell className="text-right whitespace-nowrap tabular-nums" data-col="duration">
                      {formatDuration(t.durationMinutes ?? 0)}
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {t.documentUrl && (
                          <a
                            href={t.documentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-primary hover:underline"
                            data-testid="archive-document-link"
                          >
                            <ExternalLinkIcon className="size-3.5" aria-hidden />
                            เอกสาร
                          </a>
                        )}
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`ลบงาน ${t.title}`}
                          onClick={() => setDeletingId(t.id)}
                        >
                          <Trash2Icon aria-hidden />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <TaskDialog
        mode={dialog}
        onClose={() => {
          setDialog(null);
          saveChanges();
        }}
        categories={categories}
        years={years}
        locked={Boolean(editing) && isArchiveLocked(editing as BoardTask, today, canEditArchive)}
      />
      <DeleteTaskDialog
        taskId={deletingId}
        onClose={() => {
          setDeletingId(null);
          saveChanges();
        }}
      />
      <ConflictDialog conflicts={conflicts} reloading={reloading} onReload={reloadConflicts} onDismiss={dismissConflicts} />
    </div>
  );
}
