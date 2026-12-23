import { notFound } from 'next/navigation'
import { Workspace } from '@/components/workspace'
import { Explorer } from '@/components/explorer'
import { Connections } from '@/components/connections'
import { Inspector } from '@/components/inspector'
import { Observability } from '@/components/observability'
import { Evaluation } from '@/components/evaluation'
import { Settings } from '@/components/settings'

const pages = { workspace: Workspace, explorer: Explorer, connections: Connections, inspector: Inspector, observability: Observability, evaluation: Evaluation, settings: Settings }

export function generateStaticParams() { return Object.keys(pages).map(section => ({ section })) }

export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params
  const Component = pages[section as keyof typeof pages]
  if (!Component) notFound()
  return <Component />
}
