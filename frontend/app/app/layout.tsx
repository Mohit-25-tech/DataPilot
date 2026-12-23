import { redirect } from 'next/navigation'
import { AppShell } from '@/components/app-shell'
import { authenticatedSession } from '@/lib/supabase/server'

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await authenticatedSession()
  if (!session) redirect('/login')
  return <AppShell userEmail={session.email}>{children}</AppShell>
}
