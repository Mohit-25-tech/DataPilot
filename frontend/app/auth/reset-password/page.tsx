import { redirect } from 'next/navigation'
import { AuthForm } from '@/components/auth-form'
import { authenticatedSession } from '@/lib/supabase/server'

export default async function ResetPasswordPage() {
  if (!await authenticatedSession()) redirect('/forgot-password')
  return <AuthForm mode="reset" />
}
