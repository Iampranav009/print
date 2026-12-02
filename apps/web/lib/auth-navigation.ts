/** Keep post-auth navigation on this origin, including query strings. */
export function safeAuthNext(
  value: string | null | undefined,
  fallback = "/app/print"
): string {
  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\\\x00-\x1f\x7f]/.test(value)
  ) {
    return fallback;
  }
  try {
    const parsed = new URL(value, "https://himmer.invalid");
    if (parsed.origin !== "https://himmer.invalid") return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export function getAuthOrigin(requestOrigin: string): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Ignore malformed NEXT_PUBLIC_APP_URL
    }
  }
  if (process.env.NODE_ENV === "development") {
    return requestOrigin;
  }
  return "https://www.himmer.in";
}

export function authFailurePath(next: string, error: string): string {
  const destination = safeAuthNext(next);
  const login = destination === "/vendor" || destination.startsWith("/vendor/") || destination.startsWith("/vendor?") ? "/vendor/login" : "/login";
  return `${login}?error=${encodeURIComponent(error)}&next=${encodeURIComponent(destination)}`;
}
