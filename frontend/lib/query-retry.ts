/**
 * Retry helper for transient auth/cookie propagation or cold-start errors
 * immediately after login (401 cookie settle, 503 startup, network blip).
 * Never retries deterministic client/authorization errors (403, 404, 422, 500).
 */
export function retryTransientAuth(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false
  const status =
    error && typeof error === 'object' && 'status' in error && typeof error.status === 'number'
      ? error.status
      : null
  return status === 401 || status === 503 || status === 0
}

export function transientAuthRetryDelay(attemptIndex: number): number {
  return Math.min(300 * (attemptIndex + 1), 900)
}
