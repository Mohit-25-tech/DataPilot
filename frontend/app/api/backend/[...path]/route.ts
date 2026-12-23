import { NextRequest, NextResponse } from 'next/server'
import { authenticatedSession } from '@/lib/supabase/server'

export const runtime = 'nodejs'

const CONN_ID_PATTERN = '(?:demo|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})'
const CONN_DETAIL_RE = new RegExp(`^api\\/v1\\/connections\\/${CONN_ID_PATTERN}$`)
const CONN_TEST_RE = new RegExp(`^api\\/v1\\/connections\\/${CONN_ID_PATTERN}\\/test$`)
const SAFE_CONN_QUERY_RE = new RegExp(`^${CONN_ID_PATTERN}$`)

function allowed(path: string, method: string) {
  if (method === 'POST') {
    return path === 'api/v1/agent/ask'
      || path === 'api/v1/connections'
      || path === 'api/v1/connections/test'
      || CONN_TEST_RE.test(path)
  }
  if (method === 'PATCH') {
    return path === 'api/v1/account/preferences' || CONN_DETAIL_RE.test(path)
  }
  if (method === 'DELETE') {
    return CONN_DETAIL_RE.test(path)
  }
  if (method !== 'GET') return false
  return [
    'health',
    'api/v1/account/me',
    'api/v1/connections',
    'api/v1/database/health',
    'api/v1/database/schema',
    'api/v1/database/tables',
  ].includes(path)
    || CONN_DETAIL_RE.test(path)
    || /^api\/v1\/database\/tables\/[A-Za-z0-9_.]{1,128}$/.test(path)
}

async function forward(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params
  const target = path.join('/')
  if (!allowed(target, request.method)) return NextResponse.json({ detail: { message: 'Route not available.' } }, { status: 404 })
  const session = await authenticatedSession()
  if (!session) return NextResponse.json({ detail: { message: 'Authentication required.' } }, { status: 401 })
  const base = process.env.BACKEND_URL || 'http://127.0.0.1:8000'
  const query = new URLSearchParams()
  const rawConnectionId = request.nextUrl.searchParams.get('connection_id')
  if (rawConnectionId && SAFE_CONN_QUERY_RE.test(rawConnectionId)) {
    query.set('connection_id', rawConnectionId)
  }
  const suffix = query.toString() ? `?${query.toString()}` : ''
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), request.method === 'POST' ? 105000 : 15000)
  try {
    const body = ['POST', 'PATCH'].includes(request.method) ? await request.text() : undefined
    if (body && body.length > 10000) return NextResponse.json({ detail: { message: 'Request is too large.' } }, { status: 413 })
    const response = await fetch(`${base.replace(/\/$/, '')}/${target}${suffix}`, {
      method: request.method,
      body,
      headers: { Authorization: `Bearer ${session.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      signal: controller.signal,
      cache: 'no-store',
    })
    if (response.status === 204) {
      return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
    }
    const text = await response.text()
    if (text.length > 2_000_000) return NextResponse.json({ detail: { message: 'Response is too large.' } }, { status: 502 })
    const data = JSON.parse(text)
    const result = NextResponse.json(data, { status: response.status, headers: { 'Cache-Control': 'no-store' } })
    for (const name of ['x-request-id', 'x-trace-id']) {
      const value = response.headers.get(name)
      if (value) result.headers.set(name, value)
    }
    return result
  } catch {
    return NextResponse.json({ detail: { message: 'Backend is unavailable or timed out.' } }, { status: 503 })
  } finally {
    clearTimeout(timeout)
  }
}

export const GET = forward
export const POST = forward
export const PATCH = forward
export const DELETE = forward
