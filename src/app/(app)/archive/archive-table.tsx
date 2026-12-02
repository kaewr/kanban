"use client";

import { ExternalLinkIcon, SearchIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ArchiveTask } from "@/lib/board/archive-load";
import { bangkokDate, formatThaiDateTime } from "@/lib/board/dates";
import { formatDuration } from "@/lib/board/rules";

const NO_PRESET = "__none__";
const monthLabel = (month: string) =>
  new Intl.DateTimeFormat("th-TH", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

/** FR-36: archived finished work, searchable and filterable by preset and month (not saved). */
export function ArchiveTable({ tasks }: { tasks: ArchiveTask[] }) {
  const [query, setQuery] = useState("");
  const [preset, setPreset] = useState("");
  const [month, setMonth] = useState("");

  const monthOf = (t: ArchiveTask) => (t.completedAt ? bangkokDate(t.completedAt).slice(0, 7) : "");
  const presets = useMemo(
    () => [...new Set(tasks.map((t) => t.presetName).filter((n): n is string => n !== null))].sort((a, b) => a.localeCompare(b, "th")),
    [tasks],
  );
  const months = useMemo(() => [...new Set(tasks.map(monthOf).filter(Boolean))].sort().reverse(), [tasks]);

  const q = query.trim().toLowerCase();
  const shown = tasks.filter((t) => {
    if (q && !t.title.toLowerCase().includes(q) && !(t.description ?? "").toLowerCase().includes(q)) return false;
    if (preset === NO_PRESET && t.presetName !== null) return false;
    if (preset && preset !== NO_PRESET && t.presetName !== preset) return false;
    if (month && monthOf(t) !== month) return false;
    return true;
  });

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

      <p className="text-sm text-muted-foreground" data-testid="archive-count">
        {shown.length === tasks.length ? `${tasks.length} งาน` : `แสดง ${shown.length} จาก ${tasks.length} งาน`}
      </p>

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
                  <span className="sr-only">ลิงก์เอกสาร</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((t) => (
                <TableRow key={t.id} data-task-title={t.title}>
                  <TableCell className="max-w-80">
                    <div className="font-medium break-words whitespace-normal">{t.title}</div>
                    {t.description && (
                      <div className="truncate text-xs text-muted-foreground" title={t.description}>
                        {t.description}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className={t.presetName ? undefined : "text-muted-foreground"}>{t.presetName ?? "ไม่ระบุ"}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{t.completedAt ? formatThaiDateTime(t.completedAt) : "—"}</TableCell>
                  <TableCell className="text-right whitespace-nowrap tabular-nums" data-col="duration">
                    {formatDuration(t.durationMinutes ?? 0)}
                  </TableCell>
                  <TableCell>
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
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
