"use client";

import { ArchiveIcon, LogOutIcon, UserRoundCogIcon } from "lucide-react";
import Link from "next/link";
import { useTransition } from "react";
import { logout } from "@/app/actions/auth";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { clearAllDrafts } from "@/lib/board/draft";
import { requestLeave } from "@/lib/leave-request";
import { ROUTES } from "@/lib/routes";

/** Header account menu (FR-36): archive, own profile, sign out. */
export function UserMenu({ displayName, initials }: { displayName: string; initials: string }) {
  const [pending, startTransition] = useTransition();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="flex min-w-0 items-center gap-2 rounded-full py-1 pr-3 pl-1 text-sm transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-muted"
        aria-label={`เมนูผู้ใช้ ${displayName}`}
        data-testid="user-menu"
      >
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-gold-soft text-xs font-semibold text-brand-gold ring-1 ring-brand-gold/30"
        >
          {initials}
        </span>
        <span className="hidden max-w-36 truncate md:inline">{displayName}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate">{displayName}</DropdownMenuLabel>
          <DropdownMenuItem render={<Link href={ROUTES.archive} />}>
            <ArchiveIcon aria-hidden />
            คลังงานเสร็จ
          </DropdownMenuItem>
          <DropdownMenuItem render={<Link href={ROUTES.profile} />}>
            <UserRoundCogIcon aria-hidden />
            ข้อมูลผู้ใช้
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={pending}
          onClick={() => {
            const proceed = () =>
              startTransition(async () => {
                // Board drafts live in this browser; remove them so the next person cannot see them.
                clearAllDrafts();
                await logout();
              });
            // FR-10: the board asks first when there are unsaved changes.
            requestLeave(proceed, "มีรายการที่ยังไม่บันทึก ถ้าออกจากระบบตอนนี้การเปลี่ยนแปลงจะหายไป (ร่างในเครื่องนี้จะถูกลบ)");
          }}
        >
          <LogOutIcon aria-hidden />
          ออกจากระบบ
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
