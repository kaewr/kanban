"use client";

import { CheckCheckIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { markAllNotificationsRead, markNotificationsRead } from "@/lib/notifications/actions";
import { NOTIFICATIONS_READ_EVENT } from "@/lib/notifications/live";

const tellBell = () => window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT));

/**
 * FR-39: the unread rows on this page count as read once shown (dots stay until the next visit);
 * "อ่านทั้งหมด" marks every notification. The bell reloads its count after either.
 */
export function MarkShownRead({ ids }: { ids: number[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const key = ids.join(",");

  useEffect(() => {
    if (!key) return;
    markNotificationsRead(key.split(",").map(Number))
      .then(tellBell)
      .catch(() => {});
  }, [key]);

  return (
    <Button
      variant="outline"
      size="sm"
      className="gap-1.5"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          await markAllNotificationsRead();
          tellBell();
          router.refresh();
        })
      }
    >
      <CheckCheckIcon aria-hidden />
      ทำเครื่องหมายว่าอ่านทั้งหมด
    </Button>
  );
}
