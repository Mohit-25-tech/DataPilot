import { notFound } from 'next/navigation'
import { Workspace } from '@/components/workspace'
import { Explorer } from '@/components/explorer'
import { Connections } from '@/components/connections'
import { QueryHistory } from '@/components/query-history'
import { SavedQueries } from '@/components/saved-queries'
import { Dashboards } from '@/components/dashboards'
import { Inspector } from '@/components/inspector'
import { Observability } from '@/components/observability'
import { Evaluation } from '@/components/evaluation'
import { Settings } from '@/components/settings'
import { getMonitoringUrls } from '@/lib/monitoring-config'

export const dynamic = 'force-dynamic'

const pages = {
  workspace: Workspace,
  explorer: Explorer,
  connections: Connections,
  history: QueryHistory,
  saved: SavedQueries,
  dashboards: Dashboards,
  inspector: Inspector,
  observability: Observability,
  evaluation: Evaluation,
  settings: Settings,
}

export function generateStaticParams() { return Object.keys(pages).map(section => ({ section })) }

export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params
  if (section === 'observability') {
    const { grafanaUrl, langfuseUrl } = getMonitoringUrls()
    return <Observability grafanaUrl={grafanaUrl} langfuseUrl={langfuseUrl} />
  }
  const Component = pages[section as keyof typeof pages]
  if (!Component) notFound()
  return <Component />
}
