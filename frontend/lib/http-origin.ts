/**
 * Resolve the public origin for redirects and same-origin checks behind a reverse proxy.
 *
 * Rejects wildcard bind hosts (e.g. `0.0.0.0:3001` from Next.js standalone) and strictly
 * validates forwarded host/proto headers to prevent open redirects.
 */

const SAFE_HOST_RE = /^[A-Za-z0-9.-]+(?::\d{1,5})?$/
const SAFE_IPV6_HOST_RE = /^\[[0-9a-fA-F:]+\](?::\d{1,5})?$/
const WILDCARD_HOST_RE = /^(?:0\.0\.0\.0|\[::\]|::)(?::\d{1,5})?$/

function isValidHost(host: string | undefined): host is string {
  if (!host || WILDCARD_HOST_RE.test(host)) return false
  return SAFE_HOST_RE.test(host) || SAFE_IPV6_HOST_RE.test(host)
}

function isValidProto(proto: string | undefined): proto is 'http' | 'https' {
  return proto === 'http' || proto === 'https'
}

export function getPublicOrigin(request: Request): string {
  const fwdHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  const fwdProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
  if (isValidHost(fwdHost) && isValidProto(fwdProto)) {
    return `${fwdProto}://${fwdHost}`
  }

  const parsed = new URL(request.url)
  const hostHeader = request.headers.get('host')?.split(',')[0]?.trim()
  const fallbackProto = isValidProto(fwdProto)
    ? fwdProto
    : parsed.protocol === 'https:'
      ? 'https'
      : 'http'
  if (isValidHost(hostHeader)) {
    return `${fallbackProto}://${hostHeader}`
  }
  return parsed.origin
}
