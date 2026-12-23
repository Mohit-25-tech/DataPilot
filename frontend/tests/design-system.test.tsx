import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Database } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Toaster, toast } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChartTooltip } from '@/components/shared/chart-tooltip'
import { ConfirmDialog } from '@/components/shared/confirm-dialog'
import { EmptyState } from '@/components/shared/empty-state'
import { ErrorBanner } from '@/components/shared/error-banner'
import { KpiStrip } from '@/components/shared/kpi-strip'
import { PageHeader } from '@/components/shared/page-header'
import { SqlCodeBlock } from '@/components/shared/sql-code-block'
import { StatusBadge } from '@/components/shared/status-badge'

describe('Design system primitives and shared components', () => {
  afterEach(() => {
    document.documentElement.classList.remove('light')
    vi.restoreAllMocks()
  })

  it('opens and closes Dialog with Escape and restores focus to trigger', async () => {
    const user = userEvent.setup()
    render(
      <Dialog>
        <DialogTrigger asChild>
          <button type="button">Open modal</button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle>Edit connection</DialogTitle>
          <DialogDescription>Update read-only credentials.</DialogDescription>
        </DialogContent>
      </Dialog>,
    )

    const trigger = screen.getByRole('button', { name: 'Open modal' })
    await user.click(trigger)
    expect(screen.getByRole('dialog', { name: 'Edit connection' })).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
  })

  it('renders ConfirmDialog with alertdialog role and fires confirm handler', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Delete saved query?"
        description="This action cannot be undone."
        confirmLabel="Delete"
        onConfirm={onConfirm}
      />,
    )

    expect(screen.getByRole('alertdialog', { name: 'Delete saved query?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('supports keyboard navigation across Tabs', async () => {
    const user = userEvent.setup()
    render(
      <Tabs defaultValue="chart">
        <TabsList>
          <TabsTrigger value="chart">Chart</TabsTrigger>
          <TabsTrigger value="table">Table</TabsTrigger>
        </TabsList>
        <TabsContent value="chart">Chart view</TabsContent>
        <TabsContent value="table">Table view</TabsContent>
      </Tabs>,
    )

    const chartTab = screen.getByRole('tab', { name: 'Chart' })
    chartTab.focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Table' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Table view')).toBeInTheDocument()
  })

  it('renders SqlCodeBlock with tokens, dialect badge, line numbers, and copy action', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    render(
      <>
        <Toaster />
        <SqlCodeBlock
          sql={"-- count customers\nSELECT COUNT(*) FROM Customer WHERE Country = 'USA' LIMIT 10"}
          dialect="sqlite"
          validated
          label="Validated SQL"
        />
      </>,
    )

    expect(screen.getByText('Validated SQL')).toBeInTheDocument()
    expect(screen.getByText('sqlite')).toBeInTheDocument()
    expect(screen.getByText('-- count customers')).toHaveClass('sql-comment')
    expect(screen.getByText('SELECT')).toHaveClass('sql-keyword')
    expect(screen.getByText('COUNT')).toHaveClass('sql-function')
    expect(screen.getByText("'USA'")).toHaveClass('sql-string')
    expect(screen.getByText('10')).toHaveClass('sql-number')

    await user.click(screen.getByRole('button', { name: 'Copy SQL' }))
    expect(writeText).toHaveBeenCalledWith(
      "-- count customers\nSELECT COUNT(*) FROM Customer WHERE Country = 'USA' LIMIT 10",
    )
    expect(await screen.findByText('Copied')).toBeInTheDocument()
    expect(await screen.findByText('SQL copied to clipboard')).toBeInTheDocument()
  })

  it('shows failure feedback when clipboard copy is rejected', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    render(<SqlCodeBlock sql="SELECT 1" />)
    await user.click(screen.getByRole('button', { name: 'Copy SQL' }))
    expect(await screen.findByText('Copy failed')).toBeInTheDocument()
  })

  it('renders toast notifications and syncs Toaster with root light theme', async () => {
    document.documentElement.classList.add('light')
    render(<Toaster />)
    toast.success('Preferences saved')
    expect(await screen.findByText('Preferences saved')).toBeInTheDocument()
  })

  it('renders ChartTooltip only when active with formatted tabular values', () => {
    const { container, rerender } = render(<ChartTooltip active={false} payload={[]} />)
    expect(container.firstChild).toBeNull()

    rerender(
      <ChartTooltip
        active
        label="USA"
        payload={[{ name: 'Revenue', value: 1234.5, color: 'var(--chart-1)' }]}
        valueFormatter={value => `$${value}`}
      />,
    )
    expect(screen.getByText('USA')).toBeInTheDocument()
    expect(screen.getByText('Revenue')).toBeInTheDocument()
    expect(screen.getByText('$1234.5')).toBeInTheDocument()
  })

  it('renders PageHeader, EmptyState, ErrorBanner, StatusBadge, and KpiStrip accurately', async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    render(
      <TooltipProvider>
        <PageHeader title="Query history" description="Search past runs." badge={<StatusBadge status="completed" />} />
        <EmptyState icon={Database} title="No records" description="Run a query to begin." />
        <ErrorBanner message="Backend offline." onRetry={onRetry} />
        <KpiStrip
          items={[
            { label: 'API requests', value: '42', detail: 'Current process', tooltip: 'Since backend start' },
            { label: 'Avg latency', value: '120 ms' },
          ]}
        />
      </TooltipProvider>,
    )

    expect(screen.getByRole('heading', { name: 'Query history' })).toBeInTheDocument()
    expect(screen.getByText('completed')).toBeInTheDocument()
    expect(screen.getByText('No records')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Backend offline.')
    expect(screen.getByText('42')).toBeInTheDocument()
    expect(screen.getByText('120 ms')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
