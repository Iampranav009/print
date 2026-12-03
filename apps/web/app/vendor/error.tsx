"use client";

import { BrandedErrorView } from "@/components/BrandedErrorView";

export default function VendorError({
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
      title="Partner portal unavailable"
      description="We hit an unexpected error loading your shop dashboard. Please try again in a moment."
      homeHref="/vendor"
      homeLabel="Partner home"
    />
  );
}
