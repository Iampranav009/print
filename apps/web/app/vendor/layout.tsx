import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getVendorMeData } from "@/lib/vendor-server";
import { VendorSidebar } from "@/components/vendor/VendorSidebar";
import { VendorTopBar } from "@/components/vendor/VendorTopBar";

export default async function VendorLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const headersList = await headers();
  const pathname =
    headersList.get("x-pathname") ??
    headersList.get("next-url") ??
    headersList.get("x-url") ??
    "";

  const isVendorLogin =
    pathname === "/vendor/login" || pathname.startsWith("/vendor/login/");

  if (isVendorLogin) {
    return <>{children}</>;
  }

  // Public legal pages — render without auth or sidebar
  const isLegalPage =
    pathname === "/vendor/privacy" ||
    pathname.startsWith("/vendor/privacy/") ||
    pathname === "/vendor/terms" ||
    pathname.startsWith("/vendor/terms/");

  if (isLegalPage) {
    return <>{children}</>;
  }

  const isOnboardingOrClaim =
    pathname === "/vendor/onboarding" ||
    pathname.startsWith("/vendor/onboarding/") ||
    pathname === "/vendor/claim" ||
    pathname.startsWith("/vendor/claim/");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(
      `/vendor/login?next=${encodeURIComponent(
        pathname.startsWith("/vendor") ? pathname : "/vendor"
      )}`
    );
  }

  // If already on onboarding or claim, render children directly without redirect loop or sidebar
  if (isOnboardingOrClaim) {
    return <>{children}</>;
  }

  const vendorData = await getVendorMeData(user);

  // Gate: redirect to onboarding if not set up yet
  if (!vendorData.onboarded || !vendorData.hasShop) {
    redirect("/vendor/onboarding");
  }

  const shop = vendorData?.shop ?? null;
  const profile = vendorData?.profile ?? null;
  const vendorUser = vendorData?.user ?? null;

  const userName = profile?.full_name ?? vendorUser?.name ?? user.user_metadata?.full_name ?? null;
  const userEmail = user.email ?? null;
  const userAvatar = user.user_metadata?.avatar_url ?? null;

  return (
    <div className="pb-vendor-shell min-h-screen flex">
      {/* Sidebar */}
      <VendorSidebar
        userName={userName}
        userEmail={userEmail}
        userAvatar={userAvatar}
        payoutsUnlocked={!!vendorData?.bank?.verified}
      />

      {/* Right column */}
      <div className="flex-1 flex flex-col min-w-0">
        <VendorTopBar
          shopName={shop?.name ?? null}
          shopStatus={shop?.status ?? null}
        />

        {/* Content */}
        <main className="pb-dashboard-main flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-8">
          <div className="max-w-6xl mx-auto">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
