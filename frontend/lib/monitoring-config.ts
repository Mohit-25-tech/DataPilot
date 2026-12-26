/**
 * Server-side runtime monitoring URL resolver.
 *
 * Uses dynamic bracket lookup against process.env so Next.js / Turbopack / Webpack
 * never statically inline monitoring URLs (including legacy NEXT_PUBLIC_* keys)
 * during `next build`.
 */

export interface MonitoringUrls {
  grafanaUrl: string | null
  langfuseUrl: string | null
}

export function safeHttpUrl(raw?: string | null): string | null {
  const value = raw?.trim()
  if (!value) return null
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.toString()
  } catch {
    return null
  }
}

function readRuntimeEnv(env: Record<string, string | undefined>, name: string): string | undefined {
  return env[name]
}

function resolveUrl(
  env: Record<string, string | undefined>,
  primaryKey: string,
  legacyKey: string,
): string | null {
  const primary = readRuntimeEnv(env, primaryKey)?.trim()
  if (primary) return safeHttpUrl(primary)
  return safeHttpUrl(readRuntimeEnv(env, legacyKey))
}

export function getMonitoringUrls(
  env: Record<string, string | undefined> = process.env,
): MonitoringUrls {
  return {
    grafanaUrl: resolveUrl(env, 'GRAFANA_URL', 'NEXT_PUBLIC_GRAFANA_URL'),
    langfuseUrl: resolveUrl(env, 'LANGFUSE_URL', 'NEXT_PUBLIC_LANGFUSE_URL'),
  }
}
