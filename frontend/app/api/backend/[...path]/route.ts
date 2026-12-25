import { NextRequest, NextResponse } from 'next/server'
import { authenticatedSession } from '@/lib/supabase/server'

export const runtime = 'nodejs'

const UUID_PATTERN = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
const CONN_ID_PATTERN = `(?:demo|${UUID_PATTERN})`
const CONN_DETAIL_RE = new RegExp(`^api\\/v1\\/connections\\/${CONN_ID_PATTERN}$`)
const CONN_TEST_RE = new RegExp(`^api\\/v1\\/connections\\/${CONN_ID_PATTERN}\\/test$`)
const SAFE_CONN_QUERY_RE = new RegExp(`^${CONN_ID_PATTERN}$`)
const WS_HISTORY_ITEM_RE = new RegExp(`^api\\/v1\\/workspace\\/history\\/${UUID_PATTERN}$`)
const WS_SAVED_ITEM_RE = new RegExp(`^api\\/v1\\/workspace\\/saved-queries\\/${UUID_PATTERN}$`)
const WS_SAVED_EXEC_RE = new RegExp(`^api\\/v1\\/workspace\\/saved-queries\\/${UUID_PATTERN}\\/execute$`)
const WS_VIZ_ITEM_RE = new RegExp(`^api\\/v1\\/workspace\\/visualizations\\/${UUID_PATTERN}$`)
const WS_DASH_ITEM_RE = new RegExp(`^api\\/v1\\/workspace\\/dashboards\\/${UUID_PATTERN}$`)
const WS_DASH_ITEMS_RE = new RegExp(`^api\\/v1\\/workspace\\/dashboards\\/${UUID_PATTERN}\\/items$`)
const WS_DASH_REORDER_RE = new RegExp(`^api\\/v1\\/workspace\\/dashboards\\/${UUID_PATTERN}\\/items\\/reorder$`)
const WS_DASH_ITEM_DEL_RE = new RegExp(`^api\\/v1\\/workspace\\/dashboards\\/${UUID_PATTERN}\\/items\\/${UUID_PATTERN}$`)
const WS_DASH_REFRESH_RE = new RegExp(`^api\\/v1\\/workspace\\/dashboards\\/${UUID_PATTERN}\\/refresh$`)

function publicOrigin(request: NextRequest): string {
  const fwdHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  const fwdProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  if (fwdHost && fwdProto && (fwdProto === 'http' || fwdProto === 'https') && /^[A-Za-z0-9.:-]+$/.test(fwdHost)) {
    return `${fwdProto}://${fwdHost}`
  }
  return request.nextUrl.origin
}

function allowed(path: string, method: string) {
  if (method === 'POST') {
    return path === 'api/v1/agent/ask'
      || path === 'api/v1/agent/conversation/reset'
      || path === 'api/v1/connections'
      || path === 'api/v1/connections/test'
      || path === 'api/v1/workspace/saved-queries'
      || path === 'api/v1/workspace/visualizations'
      || path === 'api/v1/workspace/dashboards'
      || CONN_TEST_RE.test(path)
      || WS_SAVED_EXEC_RE.test(path)
      || WS_DASH_ITEMS_RE.test(path)
      || WS_DASH_REFRESH_RE.test(path)
  }
  if (method === 'PATCH') {
    return path === 'api/v1/account/preferences'
      || CONN_DETAIL_RE.test(path)
      || WS_SAVED_ITEM_RE.test(path)
      || WS_VIZ_ITEM_RE.test(path)
      || WS_DASH_ITEM_RE.test(path)
      || WS_DASH_REORDER_RE.test(path)
  }
  if (method === 'DELETE') {
    return path === 'api/v1/workspace/history'
      || CONN_DETAIL_RE.test(path)
      || WS_HISTORY_ITEM_RE.test(path)
      || WS_SAVED_ITEM_RE.test(path)
      || WS_VIZ_ITEM_RE.test(path)
      || WS_DASH_ITEM_RE.test(path)
      || WS_DASH_ITEM_DEL_RE.test(path)
  }
  if (method !== 'GET') return false
  return [
    'health',
    'api/v1/account/me',
    'api/v1/connections',
    'api/v1/database/health',
    'api/v1/database/schema',
    'api/v1/database/tables',
    'api/v1/workspace/history',
    'api/v1/workspace/saved-queries',
    'api/v1/workspace/visualizations',
    'api/v1/workspace/dashboards',
  ].includes(path)
    || CONN_DETAIL_RE.test(path)
    || WS_SAVED_ITEM_RE.test(path)
    || WS_DASH_ITEM_RE.test(path)
    || /^api\/v1\/database\/tables\/[A-Za-z0-9_.]{1,128}$/.test(path)
}

async function forward(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params
  const target = path.join('/')
  if (!allowed(target, request.method)) return NextResponse.json({ detail: { message: 'Route not available.' } }, { status: 404 })
  if (['POST', 'PATCH', 'DELETE'].includes(request.method)) {
    const origin = request.headers.get('origin')
    const expectedOrigin = publicOrigin(request)
    if (origin && origin !== expectedOrigin) {
      return NextResponse.json({ detail: { message: 'Cross-origin request rejected.' } }, { status: 403 })
    }
  }
  const session = await authenticatedSession()
  if (!session) return NextResponse.json({ detail: { message: 'Authentication required.' } }, { status: 401 })
  const base = process.env.BACKEND_URL || 'http://127.0.0.1:8000'
  const query = new URLSearchParams()
  const rawConnectionId = request.nextUrl.searchParams.get('connection_id')
  if (rawConnectionId && SAFE_CONN_QUERY_RE.test(rawConnectionId)) {
    query.set('connection_id', rawConnectionId)
  }
  if (target === 'api/v1/workspace/history') {
    for (const key of ['limit', 'offset', 'q', 'status', 'date_from', 'date_to']) {
      const value = request.nextUrl.searchParams.get(key)
      if (value && value.length <= 120) query.set(key, value)
    }
  }
  const suffix = query.toString() ? `?${query.toString()}` : ''
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), request.method === 'POST' ? 105000 : 15000)
  try {
    const body = ['POST', 'PATCH'].includes(request.method) ? await request.text() : undefined
    if (body && body.length > 20000) return NextResponse.json({ detail: { message: 'Request is too large.' } }, { status: 413 })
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
    for (const name of ['x-request-id', 'x-trace-id', 'x-history-saved']) {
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
