import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET as backendGet, POST as backendPost, DELETE as backendDelete } from '@/app/api/backend/[...path]/route'
import { GET as metricsGet } from '@/app/api/dashboard/metrics/route'
import { GET as evaluationGet } from '@/app/api/dashboard/evaluation/route'

const { authenticatedSession } = vi.hoisted(() => ({ authenticatedSession: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ authenticatedSession }))

beforeEach(() => { authenticatedSession.mockReset(); authenticatedSession.mockResolvedValue(null) })

it('rejects unauthenticated backend and dashboard API requests', async () => {
  const request = new NextRequest('http://localhost:3001/api/backend/api/v1/database/schema')
  const backend = await backendGet(request, { params: Promise.resolve({ path: ['api', 'v1', 'database', 'schema'] }) })
  expect(backend.status).toBe(401)
  expect((await metricsGet()).status).toBe(401)
  expect((await evaluationGet()).status).toBe(401)
})

it('forwards only the verified token to FastAPI', async () => {
  authenticatedSession.mockResolvedValue({ token: 'verified-token', userId: 'user', email: 'user@example.com' })
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'ok' }), { status: 200 }))
  vi.stubGlobal('fetch', fetcher)
  const request = new NextRequest('http://localhost:3001/api/backend/health', { headers: { authorization: 'Bearer attacker-token' } })
  const response = await backendGet(request, { params: Promise.resolve({ path: ['health'] }) })
  expect(response.status).toBe(200)
  expect(fetcher.mock.calls[0][1].headers.Authorization).toBe('Bearer verified-token')
  vi.unstubAllGlobals()
})

it('allowlists connections routes and forwards validated connection_id only', async () => {
  authenticatedSession.mockResolvedValue({ token: 'verified-token', userId: 'user', email: 'user@example.com' })
  const fetcher = vi.fn().mockImplementation(async () => new Response(JSON.stringify([]), { status: 200 }))
  vi.stubGlobal('fetch', fetcher)
  const listReq = new NextRequest('http://localhost:3001/api/backend/api/v1/connections')
  expect((await backendGet(listReq, { params: Promise.resolve({ path: ['api', 'v1', 'connections'] }) })).status).toBe(200)

  const schemaReq = new NextRequest('http://localhost:3001/api/backend/api/v1/database/schema?connection_id=11111111-1111-1111-1111-111111111111&evil=1')
  expect((await backendGet(schemaReq, { params: Promise.resolve({ path: ['api', 'v1', 'database', 'schema'] }) })).status).toBe(200)
  expect(fetcher.mock.calls[1][0]).toBe('http://127.0.0.1:8000/api/v1/database/schema?connection_id=11111111-1111-1111-1111-111111111111')

  const invalidIdReq = new NextRequest('http://localhost:3001/api/backend/api/v1/database/schema?connection_id=../secret')
  expect((await backendGet(invalidIdReq, { params: Promise.resolve({ path: ['api', 'v1', 'database', 'schema'] }) })).status).toBe(200)
  expect(fetcher.mock.calls[2][0]).toBe('http://127.0.0.1:8000/api/v1/database/schema')

  const delBad = new NextRequest('http://localhost:3001/api/backend/api/v1/connections/not-a-uuid', { method: 'DELETE' })
  expect((await backendDelete(delBad, { params: Promise.resolve({ path: ['api', 'v1', 'connections', 'not-a-uuid'] }) })).status).toBe(404)

  const postTest = new NextRequest('http://localhost:3001/api/backend/api/v1/connections/test', { method: 'POST', body: '{}' })
  expect((await backendPost(postTest, { params: Promise.resolve({ path: ['api', 'v1', 'connections', 'test'] }) })).status).toBe(200)

  const histReq = new NextRequest('http://localhost:3001/api/backend/api/v1/workspace/history?q=sales&limit=10&evil=drop')
  expect((await backendGet(histReq, { params: Promise.resolve({ path: ['api', 'v1', 'workspace', 'history'] }) })).status).toBe(200)
  expect(fetcher.mock.calls[4][0]).toBe('http://127.0.0.1:8000/api/v1/workspace/history?limit=10&q=sales')

  const csrfReq = new NextRequest('http://localhost:3001/api/backend/api/v1/connections', { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{}' })
  expect((await backendPost(csrfReq, { params: Promise.resolve({ path: ['api', 'v1', 'connections'] }) })).status).toBe(403)
  vi.unstubAllGlobals()
})
