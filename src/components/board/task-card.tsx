"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlarmClockIcon,
  CalendarClockIcon,
  CircleCheckIcon,
  CornerDownRightIcon,
  FlagIcon,
  LightbulbIcon,
  MessageSquareTextIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlayIcon,
  PlusCircleIcon,
  TagIcon,
  BookmarkIcon,
  TimerIcon,
  Trash2Icon,
  TriangleAlertIcon,
  UserCheckIcon,
  UserRoundXIcon,
  LinkIcon,
  ClipboardCheckIcon,
} from "lucide-react";
import Link from "next/link";
import { ROUTES } from "@/lib/routes";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BOARD_COLUMNS, PRIORITY_LABEL } from "@/lib/board/constants";
import { formatThaiDate, formatThaiDateTime } from "@/lib/board/dates";
import { arrivedAt } from "@/lib/board/history";
import { dueLabel, formatDuration, suggestsLongTerm, type DueState } from "@/lib/board/rules";
import type { BoardTask } from "@/lib/board/types";
import { cn } from "@/lib/utils";
import { useBoardStore } from "@/stores/board-store-provider";
import type { TaskStatus } from "@/types/domain";
import { usePresetInfo } from "./preset-context";
import { useReviewInfo } from "./review-context";
import { PRIORITY_STYLE, STATUS_STYLE } from "./status-style";

const chip = "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset";

// FR-13: red for overdue, orange for due soon.
const DUE_STYLE = {
  overdue: {
    card: "border-l-4 border-l-rose-500 dark:border-l-rose-400",
    chip: "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/50 dark:text-rose-200 dark:ring-rose-900",
    date: "font-medium text-rose-700 dark:text-rose-300",
    icon: TriangleAlertIcon,
  },
  soon: {
    card: "border-l-4 border-l-amber-400",
    chip: "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:ring-amber-900",
    date: "font-medium text-amber-800 dark:text-amber-300",
    icon: AlarmClockIcon,
  },
} as const;

type ContentProps = {
  task: BoardTask;
  categoryName: string;
  unsaved: boolean;
  due?: DueState;
  className?: string;
  menu?: React.ReactNode;
  /** BR-50: one line with the title and small markers; details stay in the edit dialog. */
  compact?: boolean;
};

/** Presentational card, also used for the drag overlay. */
/**
 * FR-34: opens the task's document in a new tab. Stops the pointer/click from reaching the card
 * so it neither starts a drag nor opens the task dialog. Only http(s) links are ever stored.
 */
function DocumentLink({ url, title }: { url: string; title: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex size-6 shrink-0 items-center justify-center rounded-md text-primary hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      title="เปิดลิงก์เอกสาร"
      aria-label={`เปิดลิงก์เอกสารของงาน ${title}`}
      data-testid="task-document-link"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <LinkIcon className="size-3.5" aria-hidden />
    </a>
  );
}

export function TaskCardContent({ task, categoryName, unsaved, due = null, className, menu, compact = false }: ContentProps) {
  const showProgress = task.status === "long_term" && task.progress !== null;
  const dueStyle = due ? DUE_STYLE[due.kind] : null;
  const { nameOf, commentOf } = useReviewInfo();
  const inReview = task.status === "review";
  const reviewerName = inReview ? nameOf(task.reviewerId) : null;
  const reviewComment = inReview ? commentOf(task.id) : null;
  const savedHistory = useBoardStore((s) => s.history[task.id]);
  const arrived = arrivedAt(task, savedHistory);
  const presetName = usePresetInfo().nameOf(task.titlePresetId);

  if (compact) {
    return (
      <div
        data-density="compact"
        className={cn(
          "relative flex items-center gap-1.5 rounded-lg bg-card py-1.5 pr-1.5 pl-2 text-sm shadow-xs ring-1 ring-foreground/8 transition-[box-shadow,transform] duration-150",
          dueStyle?.card,
          className,
        )}
      >
        <span
          className={cn("flex size-5 shrink-0 items-center justify-center rounded-md ring-1 ring-inset", PRIORITY_STYLE[task.priority])}
          title={`ความสำคัญ${PRIORITY_LABEL[task.priority]}`}
        >
          <FlagIcon className="size-3" aria-hidden />
          <span className="sr-only">ความสำคัญ{PRIORITY_LABEL[task.priority]}</span>
        </span>
        <p className="line-clamp-2 min-w-0 flex-1 leading-snug font-medium break-words" data-testid="task-title" title={task.title}>
          {task.title}
        </p>
        {inReview && (
          <span
            className={cn("shrink-0", reviewerName ? "text-primary" : "text-muted-foreground")}
            title={reviewerName ? `รอ ${reviewerName} ตรวจ` : "ยังไม่ระบุผู้ตรวจ"}
            data-testid="task-reviewer"
          >
            {reviewerName ? <UserCheckIcon className="size-3.5" aria-hidden /> : <UserRoundXIcon className="size-3.5" aria-hidden />}
            <span className="sr-only">{reviewerName ? `รอ ${reviewerName} ตรวจ` : "ยังไม่ระบุผู้ตรวจ"}</span>
          </span>
        )}
        {due && dueStyle && (
          <span className={cn("shrink-0", dueStyle.date)} title={dueLabel(due)} data-testid="task-due-state" data-kind={due.kind}>
            <dueStyle.icon className="size-3.5" aria-hidden />
            <span className="sr-only">{dueLabel(due)}</span>
          </span>
        )}
        {task.documentUrl && <DocumentLink url={task.documentUrl} title={task.title} />}
        {unsaved && (
          <span className="size-2 shrink-0 rounded-full bg-brand-gold" title="ยังไม่บันทึก" data-testid="task-unsaved">
            <span className="sr-only">ยังไม่บันทึก</span>
          </span>
        )}
        {menu}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "relative flex flex-col gap-2.5 rounded-xl bg-card p-3 text-sm shadow-xs ring-1 ring-foreground/8 transition-[box-shadow,transform] duration-150",
        dueStyle?.card,
        className,
      )}
    >
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 leading-snug font-medium break-words" data-testid="task-title">
          {task.title}
        </p>
        {task.documentUrl && <DocumentLink url={task.documentUrl} title={task.title} />}
        {menu}
      </div>

      {/* BR-58: first line of the description, to tell similar cards apart. */}
      {task.description && (
        <p className="-mt-1.5 truncate text-xs text-muted-foreground" title={task.description} data-testid="task-description">
          {task.description}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {/* BR-63: what kind of work this is. */}
        {/* FR-37: the reviewer's own record of reviewing someone's task */}
        {task.reviewOfTaskId && (
          <span className={cn(chip, "bg-primary/10 text-primary ring-primary/20")} data-testid="task-review-badge">
            <ClipboardCheckIcon className="size-3 shrink-0" aria-hidden />
            งานตรวจ
          </span>
        )}
        {presetName && (
          <span
            className={cn(chip, "max-w-full bg-brand-gold-soft text-brand-gold ring-brand-gold/25")}
            data-testid="task-preset"
            title={`หัวข้องาน: ${presetName}`}
          >
            <BookmarkIcon className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{presetName}</span>
          </span>
        )}
        <span className={cn(chip, PRIORITY_STYLE[task.priority])}>
          <FlagIcon className="size-3" aria-hidden />
          {PRIORITY_LABEL[task.priority]}
        </span>
        <span className={cn(chip, "bg-primary/8 text-primary ring-primary/15")}>
          <TagIcon className="size-3" aria-hidden />
          {categoryName}
        </span>
        {due && dueStyle && (
          <span className={cn(chip, dueStyle.chip)} data-testid="task-due-state" data-kind={due.kind}>
            <dueStyle.icon className="size-3" aria-hidden />
            {dueLabel(due)}
          </span>
        )}
        {inReview && (
          <span
            className={cn(
              chip,
              reviewerName
                ? "bg-primary/8 text-primary ring-primary/15"
                : "bg-muted text-muted-foreground ring-foreground/10",
            )}
            data-testid="task-reviewer"
          >
            {reviewerName ? <UserCheckIcon className="size-3" aria-hidden /> : <UserRoundXIcon className="size-3" aria-hidden />}
            {reviewerName ? `รอ ${reviewerName} ตรวจ` : "ยังไม่ระบุผู้ตรวจ"}
          </span>
        )}
        {unsaved && (
          <span
            className="inline-flex items-center gap-1 text-xs font-medium text-brand-gold"
            data-testid="task-unsaved"
          >
            <span className="size-1.5 rounded-full bg-brand-gold" aria-hidden />
            ยังไม่บันทึก
          </span>
        )}
      </div>

      {showProgress && (
        <div className="flex items-center gap-2">
          <div
            role="progressbar"
            aria-label="ความคืบหน้า"
            aria-valuenow={task.progress ?? 0}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-primary/70 to-primary"
              style={{ width: `${task.progress}%` }}
            />
          </div>
          <span className="text-xs font-medium text-muted-foreground tabular-nums">{task.progress}%</span>
        </div>
      )}

      {/* BR-58: dates with time; created, arrived in this column, started, finished. */}
      <dl className="flex flex-col gap-1 border-t border-dashed pt-2 text-xs text-muted-foreground tabular-nums">
        {task.dueDate && (
          <div className={cn("flex items-center gap-1.5", dueStyle?.date)} title="กำหนดเสร็จ">
            <dt className="flex items-center gap-1">
              <CalendarClockIcon className="size-3.5" aria-hidden />
              <span className="sr-only">กำหนด</span>
            </dt>
            <dd data-testid="task-due">{formatThaiDate(task.dueDate)}</dd>
          </div>
        )}
        <TimeRow icon={PlusCircleIcon} label="สร้าง" testId="task-created" value={task.createdAt} />
        {arrived && task.status !== "done" && (
          <TimeRow icon={CornerDownRightIcon} label="ย้ายมา" testId="task-arrived" value={arrived} />
        )}
        {task.startedAt && <TimeRow icon={PlayIcon} label="เริ่ม" testId="task-started" value={task.startedAt} />}
        {task.completedAt && (
          <TimeRow
            icon={CircleCheckIcon}
            label="เสร็จ"
            testId="task-completed"
            value={task.completedAt}
            className="text-emerald-700 dark:text-emerald-400"
          />
        )}
        {/* BR-57: done tasks without minutes (older ones) read as 0 */}
        {(task.durationMinutes !== null || task.status === "done") && (
          <div className="flex items-center gap-1.5" title="เวลาที่ใช้">
            <dt className="flex items-center gap-1">
              <TimerIcon className="size-3.5" aria-hidden />
              <span className="sr-only">ใช้เวลา</span>
            </dt>
            <dd data-testid="task-duration">{formatDuration(task.durationMinutes ?? 0)}</dd>
          </div>
        )}
      </dl>

      {suggestsLongTerm(task) && (
        <p
          className="flex items-start gap-1.5 rounded-lg bg-sky-50 px-2 py-1.5 text-xs text-sky-800 dark:bg-sky-950/50 dark:text-sky-200"
          data-testid="long-term-hint"
        >
          <LightbulbIcon className="mt-px size-3.5 shrink-0" aria-hidden />
          กำหนดเสร็จเกิน 1 สัปดาห์ ลองย้ายไป &ldquo;งานระยะยาว&rdquo;
        </p>
      )}

      {reviewComment && (
        <p
          className="flex items-start gap-1.5 rounded-lg bg-primary/8 px-2 py-1.5 text-xs text-foreground"
          data-testid="task-review-comment"
        >
          <MessageSquareTextIcon className="mt-px size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="line-clamp-3">
            <span className="font-medium">{reviewerName}:</span> {reviewComment}
          </span>
        </p>
      )}
    </div>
  );
}

type SortableProps = {
  task: BoardTask;
  categoryName: string;
  unsaved: boolean;
  due: DueState;
  onEdit: () => void;
  onDelete: () => void;
  onMove: (to: TaskStatus) => void;
  compact: boolean;
  /** BR-74: archived (non-admin): no "ย้ายไป". */
  moveLocked?: boolean;
};

export function SortableTaskCard({
  task,
  categoryName,
  unsaved,
  due,
  onEdit,
  onDelete,
  onMove,
  compact,
  moveLocked = false,
}: SortableProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });

  // React events bubble out of portals to the card, so stop them here: the menu must
  // neither start a drag nor open the edit dialog.
  const menu = (
    <span
      className="contents"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-xs" aria-label={`ตัวเลือกงาน ${task.title}`} />}
      >
        <MoreHorizontalIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onEdit}>
          <PencilIcon aria-hidden />
          แก้ไข
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {/* FR-37: a review task follows the reviewed task; decisions are made on /reviews. */}
        {task.reviewOfTaskId ? (
          <DropdownMenuItem render={<Link href={ROUTES.reviews} />}>
            <ClipboardCheckIcon aria-hidden />
            ไปหน้าตรวจงาน
          </DropdownMenuItem>
        ) : moveLocked ? (
          <DropdownMenuGroup>
            <DropdownMenuLabel className="font-normal text-muted-foreground" data-testid="task-archive-locked">
              อยู่ในคลังงานเสร็จ ย้ายคอลัมน์ไม่ได้
            </DropdownMenuLabel>
          </DropdownMenuGroup>
        ) : (
        /* Fallback for moving without dragging (phones, keyboard, screen readers). */
        <DropdownMenuGroup>
          <DropdownMenuLabel>ย้ายไป</DropdownMenuLabel>
          {BOARD_COLUMNS.filter((c) => c.status !== task.status).map((c) => {
            const Icon = STATUS_STYLE[c.status].icon;
            return (
              <DropdownMenuItem key={c.status} onClick={() => onMove(c.status)}>
                <Icon aria-hidden />
                {c.label}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          <Trash2Icon aria-hidden />
          ลบงาน
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    </span>
  );

  return (
    <li
      ref={setNodeRef}
      data-task-id={task.id}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("touch-manipulation", isDragging && "opacity-40")}
      {...attributes}
      {...listeners}
      aria-roledescription="การ์ดงานที่ลากได้"
      aria-label={task.title}
      onClick={onEdit}
    >
      <TaskCardContent
        task={task}
        categoryName={categoryName}
        unsaved={unsaved}
        due={due}
        menu={menu}
        compact={compact}
        className="cursor-grab hover:-translate-y-px hover:shadow-md hover:ring-primary/25 active:cursor-grabbing"
      />
    </li>
  );
}

function TimeRow({
  icon: Icon,
  label,
  value,
  testId,
  className,
}: {
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  label: string;
  value: string;
  testId: string;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-1.5", className)} title={label}>
      <dt className="flex items-center gap-1">
        <Icon className="size-3.5" aria-hidden />
        <span>{label}</span>
      </dt>
      <dd data-testid={testId}>{formatThaiDateTime(value)}</dd>
    </div>
  );
}
