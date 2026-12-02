import { Suspense } from "react";
import { AppFooter } from "@/components/app-footer";
import { AppHeader, AppHeaderFallback } from "@/components/app-header";
import { DefaultPasswordBanner } from "@/components/default-password-banner";
import { Toaster } from "@/components/ui/sonner";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <Suspense fallback={<AppHeaderFallback />}>
        <AppHeader />
      </Suspense>
      <Suspense fallback={null}>
        <DefaultPasswordBanner />
      </Suspense>
      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 py-6">{children}</main>
      <AppFooter linkToChangelog className="border-t" />
      {/* FR-38: notification toasts, bottom right so they never cover the header's bell and menus */}
      <Toaster
        position="bottom-right"
        closeButton
        duration={6000}
        toastOptions={{ classNames: { actionButton: "!bg-primary !text-primary-foreground" } }}
      />
    </div>
  );
}
