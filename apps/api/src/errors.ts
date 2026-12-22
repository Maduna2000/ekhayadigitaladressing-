export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
    /** Seconds to wait before retrying; sent as the Retry-After header on 429 responses. */
    public retryAfterSec?: number,
  ) {
    super(message);
  }
}
