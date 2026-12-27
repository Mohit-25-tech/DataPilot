import { redirect } from 'next/navigation'
import { AuthForm } from '@/components/auth-form'
import { authenticatedSession } from '@/lib/supabase/server'

export default async function SignupPage() {
  const session = await authenticatedSession()
  if (session?.isRecovery) redirect('/auth/reset-password')
  if (session) redirect('/app')
  return <AuthForm mode="signup" />
}
