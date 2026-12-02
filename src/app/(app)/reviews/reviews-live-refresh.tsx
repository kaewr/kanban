"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { NOTIFICATION_EVENT, REVIEW_LIST_KINDS, type NotificationEventDetail } from "@/lib/notifications/live";

/** FR-38: reload the reviewer's list when a request arrives or is withdrawn while this page is open. */
export function ReviewsLiveRefresh() {
  const router = useRouter();
  useEffect(() => {
    const onNotification = (event: Event) => {
      const { kind } = (event as CustomEvent<NotificationEventDetail>).detail;
      if (REVIEW_LIST_KINDS.includes(kind)) router.refresh();
    };
    window.addEventListener(NOTIFICATION_EVENT, onNotification);
    return () => window.removeEventListener(NOTIFICATION_EVENT, onNotification);
  }, [router]);
  return null;
}
