import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Providers } from '@/components/providers'
import { Connections } from '@/components/connections'

const mocks = vi.hoisted(() => ({
  connections: vi.fn(),
  createConnection: vi.fn(),
  updateConnection: vi.fn(),
  deleteConnection: vi.fn(),
  testConnection: vi.fn(),
  testSavedConnection: vi.fn(),
}))

vi.mock('@/lib/api', () => ({
  ApiError: class ApiError extends Error {
    constructor(message: string, readonly status: number) { super(message) }
  },
  api: mocks,
}))

const DEMO = {
  id: 'demo',
  name: 'Chinook Demo',
  db_type: 'sqlite' as const,
  host: null,
  port: null,
  database_name: 'chinook',
  username: null,
  tls_mode: null,
  allowed_schemas: [],
  allowed_tables: [],
  credential_version: 0,
  last_status: 'connected' as const,
  last_tested_at: null,
  is_demo: true,
}

const PG = {
  id: '11111111-1111-1111-1111-111111111111',
  name: 'Sales PG',
  db_type: 'postgresql' as const,
  host: 'db.sales.example',
  port: 5432,
  database_name: 'sales',
  username: 'ro_user',
  tls_mode: 'require' as const,
  allowed_schemas: ['public'],
  allowed_tables: ['orders'],
  credential_version: 1,
  last_status: 'connected' as const,
  last_tested_at: null,
  is_demo: false,
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  mocks.connections.mockResolvedValue([DEMO, PG])
  mocks.testConnection.mockResolvedValue({ ok: true, status: 'connected', latency_ms: 18, message: 'Connection succeeded.' })
  mocks.createConnection.mockResolvedValue(PG)
  mocks.updateConnection.mockResolvedValue({ ...PG, name: 'Sales PG v2' })
  mocks.deleteConnection.mockResolvedValue(undefined)
  mocks.testSavedConnection.mockResolvedValue({ ok: true, status: 'connected', latency_ms: 12, message: 'Connection succeeded.' })
})

it('lists connections, allows selecting active database, and tests & adds a source', async () => {
  render(<Providers><Connections /></Providers>)
  expect(await screen.findByText('Chinook Demo')).toBeInTheDocument()
  expect(screen.getByText('Sales PG')).toBeInTheDocument()

  await fireEvent.click(screen.getByRole('button', { name: 'Use for analytics' }))
  expect(localStorage.getItem('datapilot-active-connection')).toBe(PG.id)

  await fireEvent.click(screen.getByRole('button', { name: /Add PostgreSQL source/i }))
  fireEvent.change(screen.getByLabelText('Connection name'), { target: { value: 'Analytics PG' } })
  fireEvent.change(screen.getByLabelText('Host'), { target: { value: 'db.analytics.example' } })
  fireEvent.change(screen.getByLabelText('Database name'), { target: { value: 'warehouse' } })
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'datapilot_ro' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'SuperSecret!' } })

  await fireEvent.click(screen.getByRole('button', { name: /Test connection/i }))
  await waitFor(() => expect(mocks.testConnection).toHaveBeenCalledWith(expect.objectContaining({
    host: 'db.analytics.example',
    database_name: 'warehouse',
    tls_mode: 'require',
  })))
  expect(await screen.findByRole('status')).toHaveTextContent('Connection succeeded.')

  await fireEvent.click(screen.getByRole('button', { name: /Save connection/i }))
  await waitFor(() => expect(mocks.createConnection).toHaveBeenCalled())
})

it('deletes a connection and falls back to Chinook demo', async () => {
  localStorage.setItem('datapilot-active-connection', PG.id)
  render(<Providers><Connections /></Providers>)
  expect(await screen.findByText('Sales PG')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Delete Sales PG' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }))
  await waitFor(() => expect(mocks.deleteConnection).toHaveBeenCalledWith(PG.id))
  expect(localStorage.getItem('datapilot-active-connection')).toBe('demo')
})
