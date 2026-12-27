import { readFile, stat } from 'node:fs/promises'
import { NextResponse } from 'next/server'
import { authenticatedSession } from '@/lib/supabase/server'

export const runtime = 'nodejs'

export async function GET() {
  const session = await authenticatedSession()
  if (!session) return NextResponse.json({ detail: { message: 'Authentication required.' } }, { status: 401 })
  if (session.isRecovery) {
    return NextResponse.json(
      { detail: { message: 'Complete password reset before accessing evaluation reports.' } },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    )
  }
  const path = process.env.EVALUATION_REPORT_PATH
  if (!path) return NextResponse.json({ detail: { message: 'No evaluation report configured.' } }, { status: 404 })
  try {
    const file = await stat(path)
    if (!file.isFile() || file.size > 2_000_000) throw new Error('Invalid report')
    const report = JSON.parse(await readFile(path, 'utf-8'))
    if (!['mocked', 'live'].includes(report.measurement) || !report.overall || !report.categories || !report.providers) throw new Error('Invalid report')
    return NextResponse.json({ measurement: report.measurement, mode: report.mode, dataset_version: report.dataset_version, overall: report.overall, categories: report.categories, providers: report.providers }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ detail: { message: 'Evaluation report is unavailable.' } }, { status: 404 })
  }
}
