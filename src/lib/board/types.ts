import type { TaskPriority, TaskStatus } from "@/types/domain";

/** One column change, recorded client-side for task_history (moved_at). */
export type TaskMove = { from: TaskStatus | null; to: TaskStatus; movedAt: string };

/** Board task in client state (camelCase mirror of the tasks row). */
export type BoardTask = {
  id: string;
  ownerId: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  categoryId: string;
  priority: TaskPriority;
  year: number;
  dueDate: string | null;
  progress: number | null;
  position: number;
  carriedFromYear: number | null;
  startedAt: string | null;
  completedAt: string | null;
  /** BR-53: who is asked to review; only set while status is "review". */
  reviewerId: string | null;
  /** BR-57: minutes worked, only while status is "done". */
  durationMinutes: number | null;
  version: number;
  isDeleted: boolean;
  createdAt: string;
  /**
   * BR-63: the task's title preset ("หัวข้องาน"), null = ไม่ระบุ. Undefined only for tasks kept
   * in a draft from before v1.5.0: the save then leaves the stored value alone.
   */
  titlePresetId?: string | null;
  /** FR-37: set on a reviewer's review task ("ตรวจ: …"); its column follows that task. Read-only. */
  reviewOfTaskId?: string | null;
  /** FR-34: link to the task's document (http/https). Undefined only in drafts from before v1.7.0. */
  documentUrl?: string | null;
  /** Last saved change (any field). Absent for tasks not saved yet. Used by the day filter (FR-33). */
  updatedAt?: string | null;
  /** Created in this session, not in the database yet. */
  isNew: boolean;
  /** Column changes since the last save (for FR-09 / task_history). */
  moves: TaskMove[];
};

export type BoardCategory = { id: string; name: string; isActive: boolean };

/** Fields editable in the task dialog. */
export type TaskInput = {
  title: string;
  description: string;
  categoryId: string;
  priority: TaskPriority;
  year: number;
  dueDate: string | null;
  progress: number | null;
  startedAt: string | null;
  completedAt: string | null;
  reviewerId: string | null;
  durationMinutes: number | null;
  /** BR-63: chosen title preset; undefined keeps the current one. */
  titlePresetId?: string | null;
  /** FR-34: document link, "" = none. */
  documentUrl: string;
};

/** BR-63 / BR-64: a title preset; unitId null = shared by every unit. */
export type BoardPreset = { id: string; name: string; unitId: string | null; sortOrder: number };
