import { NextRequest, NextResponse } from 'next/server'

export const runtime = 'nodejs'

function allowed(path: string, method: string) {
  if (method === 'POST') return path === 'api/v1/agent/ask'
  if (method !== 'GET') return false
  return ['health', 'api/v1/database/health', 'api/v1/database/schema', 'api/v1/database/tables'].includes(path)
    || /^api\/v1\/database\/tables\/[A-Za-z0-9_]{1,128}$/.test(path)
}

async function forward(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params
  const target = path.join('/')
  if (!allowed(target, request.method)) return NextResponse.json({ detail: { message: 'Route not available.' } }, { status: 404 })
  const base = process.env.BACKEND_URL || 'http://127.0.0.1:8000'
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), request.method === 'POST' ? 105000 : 15000)
  try {
    const body = request.method === 'POST' ? await request.text() : undefined
    if (body && body.length > 10000) return NextResponse.json({ detail: { message: 'Request is too large.' } }, { status: 413 })
    const response = await fetch(`${base.replace(/\/$/, '')}/${target}`, {
      method: request.method,
      body,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      signal: controller.signal,
      cache: 'no-store',
    })
    const text = await response.text()
    if (text.length > 2_000_000) return NextResponse.json({ detail: { message: 'Response is too large.' } }, { status: 502 })
    const data = JSON.parse(text)
    const result = NextResponse.json(data, { status: response.status })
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
