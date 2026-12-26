import { redirect } from 'next/navigation'
import { AuthForm } from '@/components/auth-form'
import { authenticatedSession } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export default async function ResetPasswordPage() {
  if (!await authenticatedSession()) redirect('/forgot-password?error=recovery_expired')
  return <AuthForm mode="reset" />
}
