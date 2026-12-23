'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, BarChart3 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

type Mode = 'login' | 'signup' | 'forgot' | 'reset'

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (mode !== 'login') return
    const code = new URLSearchParams(window.location.search).get('error')
    if (!code) return
    const text = code === 'configuration'
      ? 'Authentication is not configured yet. Check your Supabase environment settings.'
      : 'That confirmation link is invalid or expired. Request a new link or try signing in.'
    const id = window.setTimeout(() => setError(text), 0)
    return () => window.clearTimeout(id)
  }, [mode])
  const title = { login: 'Welcome back.', signup: 'Create your workspace.', forgot: 'Reset your password.', reset: 'Choose a new password.' }[mode]
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    try {
      const client = createClient()
      if (mode === 'login') {
        const { error } = await client.auth.signInWithPassword({ email, password })
        if (error) throw error
        router.replace('/app'); router.refresh()
      } else if (mode === 'signup') {
        const { data, error } = await client.auth.signUp({ email, password, options: { emailRedirectTo: `${window.location.origin}/auth/callback` } })
        if (error) throw error
        if (data?.session) { router.replace('/app'); router.refresh() }
        else setMessage('Check your inbox for a confirmation link, then sign in.')
      } else if (mode === 'forgot') {
        const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/auth/callback?next=/auth/reset-password` })
        if (error) throw error
        setMessage('If an account exists, a reset link has been sent.')
      } else {
        const { error } = await client.auth.updateUser({ password })
        if (error) throw error
        setMessage('Password updated. You can continue to your workspace.')
      }
    } catch (failure) {
      setError(
        failure instanceof Error && failure.message === 'Authentication is not configured'
          ? failure.message
          : mode === 'login'
            ? 'Unable to sign in. Check your email and password, and confirm your email if you just signed up.'
            : 'Unable to complete this request. Check your details and try again.',
      )
    } finally { setBusy(false) }
  }
  return <div className="flex min-h-screen items-center justify-center bg-background px-5 py-12"><div className="w-full max-w-md"><Link href="/" className="mb-10 flex items-center justify-center gap-3 text-xl font-bold"><span className="brand-mark"><BarChart3 size={20} /></span>DataPilot<span className="text-primary">.</span></Link><div className="panel p-8 shadow-2xl shadow-primary/5"><div className="eyebrow">SECURE ACCESS</div><h1 className="mt-3 text-3xl font-semibold tracking-tight">{title}</h1><p className="mt-2 text-sm leading-6 text-muted-foreground">{mode === 'signup' ? 'Start exploring approved data with clear security boundaries.' : mode === 'login' ? 'Sign in to your analytics workspace.' : mode === 'forgot' ? 'We will email you a secure recovery link.' : 'Use a new password of at least eight characters.'}</p><form onSubmit={submit} className="mt-8 space-y-5">{mode !== 'reset' && <label className="block text-xs font-semibold">Email address<input type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" placeholder="you@company.com" /></label>}{mode !== 'forgot' && <label className="block text-xs font-semibold">Password<input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={8} value={password} onChange={event => setPassword(event.target.value)} className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary" placeholder="At least 8 characters" /></label>}{error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{error}</p>}{message && <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">{message}</p>}<button type="submit" disabled={busy} className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy ? 'Please wait…' : { login: 'Sign in', signup: 'Create account', forgot: 'Send reset link', reset: 'Update password' }[mode]} <ArrowRight size={15} /></button></form>{mode === 'reset' && message ? <Link href="/app" className="mt-6 block text-center text-sm text-primary">Continue to workspace</Link> : <div className="mt-6 flex items-center justify-between gap-2 text-xs text-muted-foreground">{mode === 'login' ? <><Link href="/signup" className="hover:text-primary">Create an account</Link><Link href="/forgot-password" className="hover:text-primary">Forgot password?</Link></> : <Link href="/login" className="hover:text-primary">Back to sign in</Link>}</div>}</div><p className="mt-6 text-center text-xs text-muted-foreground">Your session is managed by Supabase Auth.</p></div></div>
}
