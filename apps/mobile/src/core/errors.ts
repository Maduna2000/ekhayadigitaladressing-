import { HttpError, NetworkError } from "./api";

/** Plain-language text for an error, including how long to wait after a rate limit. */
export function describeError(e: unknown): string {
  if (e instanceof HttpError) {
    if (e.status === 429) {
      const s = e.retryAfterSec ?? 60;
      return s >= 120 ? `Too many attempts. Please try again in about ${Math.ceil(s / 60)} minutes.` : "Too many attempts. Please wait a minute and try again.";
    }
    if (e.status === 401) return "You are signed out. Sign in to continue.";
    return e.message;
  }
  if (e instanceof NetworkError) return "No connection. Check your internet and try again.";
  return e instanceof Error ? e.message : "Something went wrong";
}
