// A failed call to an AI provider. `status` is the HTTP status when known (429 = rate limited,
// 5xx = provider trouble, 401/403 = bad key). The chain moves on to the next provider either way.
export class AiCallError extends Error {
  constructor(message, status = null) {
    super(message);
    this.name = 'AiCallError';
    this.status = status;
  }
}

export const isRetryable = (err) => err?.status === 503 || err?.status === 502 || err?.status === 500;
