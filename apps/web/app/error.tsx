"use client";

import { BrandedErrorView } from "@/components/BrandedErrorView";

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <BrandedErrorView error={error} reset={reset} />;
}
