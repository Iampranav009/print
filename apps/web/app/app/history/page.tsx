import React from "react";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { fetchUserJobsSafe } from "@/lib/jobs";
import { HistoryClient } from "./history-client";

export const metadata: Metadata = {
  title: "Print History",
  description: "View your past print jobs — status and cost for each order.",
  robots: { index: false, follow: false },
};

export default async function HistoryPage() {
  const authed = await createClient();
  const {
    data: { user },
  } = await authed.auth.getUser();

  const { jobs, error } = user
    ? await fetchUserJobsSafe(user.id)
    : { jobs: [], error: null };

  if (error) {
    return (
      <main className="mx-auto max-w-lg px-4 py-12 text-center">
        <h1 className="text-lg font-semibold text-label">Print History Unavailable</h1>
        <p className="mt-2 text-sm text-secondary-label">{error}</p>
      </main>
    );
  }

  return <HistoryClient initialJobs={jobs} />;
}
