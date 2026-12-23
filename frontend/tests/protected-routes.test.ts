import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET as backendGet } from '@/app/api/backend/[...path]/route'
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
