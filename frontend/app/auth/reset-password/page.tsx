import { redirect } from 'next/navigation'
import { AuthForm } from '@/components/auth-form'
import { authenticatedSession } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export default async function ResetPasswordPage() {
  const session = await authenticatedSession()
  if (!session) redirect('/forgot-password?error=recovery_expired')
  if (!session.isRecovery) redirect('/app')
  return <AuthForm mode="reset" />
}
