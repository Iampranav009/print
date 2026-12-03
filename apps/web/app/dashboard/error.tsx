"use client";

import { BrandedErrorView } from "@/components/BrandedErrorView";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <BrandedErrorView
      error={error}
      reset={reset}
      title="Admin dashboard error"
      description="An unexpected error occurred while loading admin data. Please retry."
      homeHref="/dashboard"
      homeLabel="Admin home"
    />
  );
}
