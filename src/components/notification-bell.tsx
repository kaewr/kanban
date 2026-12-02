"use client";

import { BellIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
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
import { loadNotifications, markNotificationsRead, type NotificationFeed } from "@/lib/notifications/actions";
import {
  NOTIFICATION_EVENT,
  NOTIFICATIONS_READ_EVENT,
  freshNotifications,
  type NotificationEventDetail,
} from "@/lib/notifications/live";
import { ROUTES } from "@/lib/routes";
import Link from "next/link";
import { notificationHref, notificationText } from "@/lib/reviews";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

// Fallback only: while Realtime is connected the bell does not poll (FR-38 / BR-72).
const POLL_MS = 120_000;

const timeAgo = (iso: string) =>
  new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "short", timeStyle: "short" }).format(
    new Date(iso),
  );

/**
 * BR-56 / BR-72: in-app notifications.
 * - New rows arrive at once through Supabase Realtime (RLS: own rows only).
 * - The feed is loaded on mount, when the tab becomes visible again and when Realtime (re)connects;
 *   every 2 minutes only while Realtime is not connected (blocked network, reconnecting).
 * - Whichever load finds an unread notification not seen before shows a toast and tells /reviews.
 */
export function NotificationBell({ userId }: { userId: string }) {
  const router = useRouter();
  const [feed, setFeed] = useState<NotificationFeed>({ unread: 0, hiddenUnread: 0, items: [] });
  // Realtime connected (also lets tests wait for the subscription).
  const [live, setLive] = useState(false);
  // Latest router for toast actions without re-subscribing.
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);
  // Notification ids already shown; null until the first load (old ones never toast).
  const seenRef = useRef<Set<number> | null>(null);

  const load = useCallback(async () => {
    const next = await loadNotifications().catch(() => null);
    if (!next) return;
    setFeed(next);
    const seen = seenRef.current;
    seenRef.current = new Set([...(seen ?? []), ...next.items.map((n) => n.id)]);
    for (const item of freshNotifications(next.items, seen)) {
      window.dispatchEvent(new CustomEvent<NotificationEventDetail>(NOTIFICATION_EVENT, { detail: { kind: item.kind } }));
      toast(notificationText(item.kind, item.actor), {
        description: item.taskTitle,
        action: { label: "เปิด", onClick: () => routerRef.current.push(notificationHref(item.kind)) },
      });
    }
  }, []);

  // First load, and again whenever the tab comes back into view.
  useEffect(() => {
    // Loaded from a callback (not the effect body) so the feed never updates mid-render.
    const first = window.setTimeout(() => void load(), 0);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const onRead = () => void load(); // /notifications marked some as read
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(NOTIFICATIONS_READ_EVENT, onRead);
    return () => {
      window.clearTimeout(first);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(NOTIFICATIONS_READ_EVENT, onRead);
    };
  }, [load]);

  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    (async () => {
      // Realtime checks RLS with the signed-in user's token.
      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      if (data.session) await supabase.realtime.setAuth(data.session.access_token);
      if (cancelled) return; // unmounted while waiting
      channel = supabase
        .channel(`notifications:${userId}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` },
          () => void load(),
        )
        .subscribe((status) => {
          if (cancelled) return;
          const connected = status === "SUBSCRIBED";
          setLive(connected);
          // (Re)connected: pick up anything sent while the connection was down.
          if (connected) void load();
        });
    })();

    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [userId, load]);

  // Fallback polling, only while Realtime is not connected and the tab is visible.
  useEffect(() => {
    if (live) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [live, load]);

  function onOpenChange(open: boolean) {
    // FR-39: opening the list reads only what it shows; older unread ones stay counted.
    const shown = feed.items.filter((n) => !n.read).map((n) => n.id);
    if (!open || shown.length === 0) return;
    setFeed((f) => ({ ...f, unread: Math.max(0, f.unread - shown.length) })); // dots stay until the next load
    // Reload afterwards: a load started before this (e.g. on connect) may land late with the old count.
    markNotificationsRead(shown)
      .then(() => load())
      .catch(() => {});
  }

  const label = feed.unread > 0 ? `การแจ้งเตือน ยังไม่อ่าน ${feed.unread} รายการ` : "การแจ้งเตือน";

  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={label}
            className="relative"
            data-testid="notification-bell"
            data-live={live ? "on" : "off"}
          />
        }
      >
        <BellIcon aria-hidden />
        {feed.unread > 0 && (
          <span
            className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white tabular-nums"
            data-testid="notification-count"
          >
            {feed.unread > 9 ? "9+" : feed.unread}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <DropdownMenuGroup>
          <DropdownMenuLabel>การแจ้งเตือน</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {feed.items.length === 0 ? (
            <p className="px-2 py-4 text-center text-sm text-muted-foreground">ยังไม่มีการแจ้งเตือน</p>
          ) : (
            feed.items.map((n) => (
              <DropdownMenuItem
                key={n.id}
                onClick={() => router.push(notificationHref(n.kind))}
                className="flex flex-col items-start gap-0.5 py-2"
                data-testid="notification-item"
              >
                <span className="flex w-full items-start gap-2">
                  <span
                    aria-hidden
                    className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-primary")}
                  />
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="font-medium">{notificationText(n.kind, n.actor)}</span>
                    <span className="block truncate text-muted-foreground">{n.taskTitle}</span>
                    {n.message && <span className="line-clamp-2 block text-xs">&ldquo;{n.message}&rdquo;</span>}
                  </span>
                </span>
                <span className="pl-4 text-xs text-muted-foreground">{timeAgo(n.createdAt)}</span>
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        {/* FR-39: everything else is on /notifications */}
        {feed.hiddenUnread > 0 && (
          <p className="px-2 pt-1 text-xs text-muted-foreground" data-testid="notification-hidden-unread">
            และอีก {feed.hiddenUnread} รายการที่ยังไม่อ่าน
          </p>
        )}
        <DropdownMenuItem render={<Link href={ROUTES.notifications} />} className="justify-center text-primary">
          ดูทั้งหมด
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
