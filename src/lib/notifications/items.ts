// Notification rows -> display items with the actor's name. Server only (service-role name list).
import "server-only";
import { listPeople } from "@/lib/people";

export type NotificationItem = {
  id: number;
  kind: string;
  actor: string;
  taskTitle: string;
  message: string | null;
  createdAt: string;
  read: boolean;
};

type NotificationRow = {
  id: number;
  kind: string;
  actor_id: string | null;
  task_title: string;
  message: string | null;
  created_at: string;
  read_at: string | null;
};

/** Rows -> items with the actor's name (shared by the bell and /notifications). */
export async function toItems(rows: NotificationRow[]): Promise<NotificationItem[]> {
  const names = rows.some((n) => n.actor_id)
    ? new Map((await listPeople()).map((p) => [p.id, p.name]))
    : new Map<string, string>();
  return rows.map((n) => ({
    id: n.id,
    kind: n.kind,
    actor: (n.actor_id && names.get(n.actor_id)) || "ระบบ",
    taskTitle: n.task_title,
    message: n.message,
    createdAt: n.created_at,
    read: n.read_at !== null,
  }));
}
