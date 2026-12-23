import { redirect } from 'next/navigation'
import { AuthForm } from '@/components/auth-form'
import { authenticatedSession } from '@/lib/supabase/server'

export default async function SignupPage() {
  if (await authenticatedSession()) redirect('/app')
  return <AuthForm mode="signup" />
}
