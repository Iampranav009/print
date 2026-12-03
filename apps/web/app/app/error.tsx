"use client";

import { BrandedErrorView } from "@/components/BrandedErrorView";

export default function CustomerAppError({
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
      title="Could not load print app"
      description="Something went wrong while loading this screen. Your recent orders remain available in Print History."
      homeHref="/app/print"
      homeLabel="Back to print"
    />
  );
}
