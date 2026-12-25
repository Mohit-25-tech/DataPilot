import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '@/lib/api'

afterEach(() => vi.unstubAllGlobals())

describe('typed API client', () => {
  it('submits to the same-origin agent endpoint', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'completed', answer: '42' }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetcher)
    await expect(api.ask('How many artists?')).resolves.toMatchObject({ status: 'completed' })
    expect(fetcher).toHaveBeenCalledWith('/api/backend/api/v1/agent/ask', expect.objectContaining({ method: 'POST', body: JSON.stringify({ question: 'How many artists?' }) }))
  })

  it('returns structured policy rejection responses for inspection', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'rejected', agent: { trace: [] }, answer: 'Rejected' }), { status: 422 })))
    await expect(api.ask('Delete data')).resolves.toMatchObject({ status: 'rejected' })
  })

  it('sanitizes connectivity errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('private network detail')))
    await expect(api.health()).rejects.toMatchObject({ code: 'CONNECTION_FAILED' })
    await expect(api.health()).rejects.not.toThrow('private network detail')
  })

  it('surfaces endpoint error codes without exposing raw responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: { code: 'REQUEST_TOO_LARGE', message: 'Request is too large.' } }), { status: 413 })))
    await expect(api.ask('x')).rejects.toMatchObject({ status: 413, code: 'REQUEST_TOO_LARGE' } satisfies Partial<ApiError>)
  })

  it('surfaces FastAPI string detail messages cleanly', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'Application database unavailable' }), { status: 503 })))
    await expect(api.account()).rejects.toMatchObject({ status: 503, message: 'Application database unavailable' } satisfies Partial<ApiError>)
  })

  it('formats Pydantic 422 validation error arrays safely without leaking raw input', async () => {
    const payload = {
      detail: [
        {
          type: 'value_error',
          loc: ['body', 'question'],
          msg: 'Value error, Question contains an invalid control character',
          input: 'SUPER_SECRET_USER_INPUT',
        },
      ],
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 422 })))
    await expect(api.ask('bad')).rejects.toMatchObject({
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'Question contains an invalid control character.',
    } satisfies Partial<ApiError>)
    await expect(api.ask('bad')).rejects.not.toThrow('SUPER_SECRET_USER_INPUT')
  })

  it('falls back to a clear message when a 422 body has no parseable detail', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: [] }), { status: 422 })))
    await expect(api.ask('bad')).rejects.toMatchObject({
      status: 422,
      message: 'Please review your input and try again.',
    } satisfies Partial<ApiError>)
  })
})
