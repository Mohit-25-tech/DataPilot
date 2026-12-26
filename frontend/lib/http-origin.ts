/**
 * Resolve the public origin for redirects and same-origin checks behind a reverse proxy.
 *
 * Rejects wildcard bind hosts (e.g. `0.0.0.0:3001` from Next.js standalone) and strictly
 * validates forwarded host/proto headers to prevent open redirects.
 */

const SAFE_HOST_RE = /^[A-Za-z0-9.-]+(?::(\d{1,5}))?$/
const SAFE_IPV6_HOST_RE = /^\[[0-9a-fA-F:]+\](?::(\d{1,5}))?$/
const WILDCARD_HOST_RE = /^(?:0\.0\.0\.0|\[::\]|::)(?::\d{1,5})?$/

function hasValidPort(match: RegExpMatchArray): boolean {
  if (!match[1]) return true
  const port = Number(match[1])
  return Number.isInteger(port) && port >= 1 && port <= 65535
}

function isValidHost(host: string | undefined): host is string {
  if (!host || host.includes(',') || WILDCARD_HOST_RE.test(host)) return false
  const hostMatch = SAFE_HOST_RE.exec(host)
  if (hostMatch) return hasValidPort(hostMatch)
  const ipv6Match = SAFE_IPV6_HOST_RE.exec(host)
  return ipv6Match ? hasValidPort(ipv6Match) : false
}

function isValidProto(proto: string | undefined): proto is 'http' | 'https' {
  return proto === 'http' || proto === 'https'
}

export function getPublicOrigin(request: Request): string {
  const parsed = new URL(request.url)
  const rawFwdHost = request.headers.get('x-forwarded-host')?.trim()
  const rawHost = request.headers.get('host')?.trim()
  const fwdProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
  const proto = isValidProto(fwdProto)
    ? fwdProto
    : parsed.protocol === 'https:'
      ? 'https'
      : 'http'

  // Caddy overwrites X-Forwarded-Host with {host}; reject comma-separated lists
  // and ignore X-Forwarded-Host if it conflicts with a valid non-wildcard Host header.
  if (isValidHost(rawFwdHost) && isValidProto(fwdProto)) {
    if (!isValidHost(rawHost) || rawHost.toLowerCase() === rawFwdHost.toLowerCase()) {
      return `${fwdProto}://${rawFwdHost}`
    }
  }

  if (isValidHost(rawHost)) {
    return `${proto}://${rawHost}`
  }
  return parsed.origin
}
