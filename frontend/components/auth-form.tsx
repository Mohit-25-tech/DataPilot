'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, CheckCircle2, Database, Eye, EyeOff, KeyRound, Loader2, LockKeyhole, ShieldCheck } from 'lucide-react'
import { BrandLogo } from '@/components/landing/brand-logo'
import { DotGrid } from '@/components/landing/dot-grid'
import { ThemeToggle } from '@/components/landing/theme-toggle'
import { SqlCodeBlock } from '@/components/shared/sql-code-block'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ACTIVE_CONN_KEY, LAST_USER_KEY, SESSION_KEY } from '@/components/providers'
import { createClient } from '@/lib/supabase/client'

type Mode = 'login' | 'signup' | 'forgot' | 'reset'

const AUTH_COPY: Record<Mode, { title: string; subtitle: string; submit: string }> = {
  login: {
    title: 'Sign in to DataPilot',
    subtitle: 'Enter your credentials to open your protected analytics workspace.',
    submit: 'Sign in',
  },
  signup: {
    title: 'Create your workspace',
    subtitle: 'Start exploring the Chinook demo or your read-only PostgreSQL sources.',
    submit: 'Create account',
  },
  forgot: {
    title: 'Reset your password',
    subtitle: 'We will email you a secure link to choose a new password.',
    submit: 'Send reset link',
  },
  reset: {
    title: 'Choose a new password',
    subtitle: 'Use a strong password of at least eight characters.',
    submit: 'Update password',
  },
}

const SHOWCASE_SQL = `SELECT Country, COUNT(*) AS customers
FROM Customer
GROUP BY Country
ORDER BY customers DESC
LIMIT 5;`

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [resetNeedsLogout, setResetNeedsLogout] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (mode !== 'login' && mode !== 'forgot') return
    const params = new URLSearchParams(window.location.search)
    const code = params.get('error')
    const verified = mode === 'login' && params.get('verified') === '1'
    const resetDone = mode === 'login' && params.get('reset') === '1'
    if (!code && !verified && !resetDone) return
    const id = window.setTimeout(() => {
      if (verified) {
        setMessage('Your email address is verified. Sign in below to open your workspace.')
      } else if (resetDone) {
        setMessage('Your password has been updated. Sign in with your new password.')
      } else if (code) {
        const text =
          code === 'configuration'
            ? 'Authentication is not configured yet. Check your Supabase environment settings.'
            : code === 'expired'
              ? 'This confirmation link is expired or was already used. If your email is already confirmed, sign in below; otherwise sign up again to request a new link.'
              : code === 'pkce'
                ? 'Confirmation could not start a session in this browser (for example, if the link opened in a different browser or app). If your email is already confirmed, sign in below.'
                : code === 'recovery_expired'
                  ? 'This password reset link is invalid or expired. Request a new link below.'
                  : 'That confirmation link is invalid or expired. Request a new link or try signing in.'
        setError(text)
      }
    }, 0)
    return () => window.clearTimeout(id)
  }, [mode])

  const copy = AUTH_COPY[mode]

  async function clearRecoveryAndRedirect() {
    let logoutOk = false
    try {
      const logoutResponse = await fetch('/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'manual',
      })
      logoutOk = logoutResponse.type === 'opaqueredirect' || logoutResponse.ok
    } catch {
      logoutOk = false
    }
    if (!logoutOk) {
      setResetNeedsLogout(true)
      setMessage('')
      setError(
        'Your password was updated, but the recovery session could not be cleared yet. Click "Clear session & sign in" below to finish.',
      )
      return
    }
    setResetNeedsLogout(false)
    sessionStorage.removeItem(SESSION_KEY)
    localStorage.removeItem(ACTIVE_CONN_KEY)
    localStorage.removeItem(LAST_USER_KEY)
    setMessage('Password updated successfully. Redirecting to sign in…')
    window.location.replace('/login?reset=1')
  }

  async function retryResetLogout() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await clearRecoveryAndRedirect()
    } finally {
      setBusy(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const client = createClient()
      if (mode === 'login') {
        const { error } = await client.auth.signInWithPassword({ email: email.trim(), password })
        if (error) throw error
        // Ensure browser auth client has flushed session cookies before navigating to /app.
        if (typeof client.auth.getSession === 'function') {
          await client.auth.getSession().catch(() => undefined)
        }
        router.replace('/app')
        router.refresh()
      } else if (mode === 'signup') {
        const { data, error } = await client.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
        })
        if (error) throw error
        if (data?.session && typeof client.auth.signOut === 'function') {
          // Enforce explicit verification/sign-in flow rather than auto-entering /app.
          await client.auth.signOut({ scope: 'local' }).catch(() => undefined)
        }
        setMessage(
          'If this email is eligible for a new account, we sent a confirmation link. If you already have an account, sign in or use Forgot password.',
        )
      } else if (mode === 'forgot') {
        const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/auth/callback?next=/auth/reset-password`,
        })
        if (error) throw error
        setMessage(
          'If an account exists for that email, a password reset link has been sent. Check your inbox and spam folder.',
        )
      } else {
        if (password.length < 8) {
          setError('Password must be at least 8 characters long.')
          return
        }
        if (password !== confirmPassword) {
          setError('Passwords do not match. Please re-enter both fields.')
          return
        }
        const { error } = await client.auth.updateUser({ password })
        if (error) throw error
        setPassword('')
        setConfirmPassword('')
        await clearRecoveryAndRedirect()
      }
    } catch (failure) {
      const errCode =
        failure && typeof failure === 'object' && 'code' in failure && typeof failure.code === 'string'
          ? failure.code.toLowerCase()
          : ''
      const errName =
        failure && typeof failure === 'object' && 'name' in failure && typeof failure.name === 'string'
          ? failure.name.toLowerCase()
          : ''
      setError(
        failure instanceof Error && failure.message === 'Authentication is not configured'
          ? failure.message
          : mode === 'login'
            ? 'Unable to sign in. Check your email and password, and confirm your email if you just signed up.'
            : mode === 'reset' && errCode === 'same_password'
              ? 'Choose a new password that is different from your current password.'
              : mode === 'reset' && (errCode === 'session_expired' || errCode === 'auth_session_missing' || errName.includes('sessionmissing'))
                ? 'Your reset session expired. Request a new link from Forgot password.'
                : 'Unable to complete this request. Check your details and try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-screen bg-background text-foreground lg:grid-cols-[1.05fr_0.95fr]">
      {/* Form column */}
      <div className="flex flex-col px-5 py-6 sm:px-10">
        <div className="flex items-center justify-between gap-4">
          <Link href="/" className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">
            <BrandLogo size="sm" />
          </Link>
          <ThemeToggle />
        </div>

        <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground">{copy.title}</h1>
            <p className="text-sm leading-relaxed text-muted-foreground">{copy.subtitle}</p>
          </div>

          {resetNeedsLogout ? (
            <div className="mt-7 space-y-4">
              {error && (
                <p
                  role="alert"
                  className="rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs leading-relaxed text-destructive"
                >
                  {error}
                </p>
              )}
              <Button type="button" disabled={busy} onClick={retryResetLogout} className="h-10 w-full">
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Clearing session…
                  </>
                ) : (
                  <>
                    Clear session &amp; sign in
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </Button>
            </div>
          ) : (
          <form onSubmit={submit} className="mt-7 space-y-4">
            {mode !== 'reset' && (
              <div className="space-y-1.5">
                <Label htmlFor="auth-email">Email address</Label>
                <Input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={event => setEmail(event.target.value)}
                  placeholder="you@company.com"
                  className="h-10"
                />
              </div>
            )}

            {mode !== 'forgot' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="auth-password">Password</Label>
                  {mode === 'login' && (
                    <Link href="/forgot-password" className="text-xs font-medium text-muted-foreground transition-colors hover:text-primary">
                      Forgot password?
                    </Link>
                  )}
                </div>
                <div className="relative">
                  <Input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    required
                    minLength={8}
                    value={password}
                    onChange={event => setPassword(event.target.value)}
                    placeholder="At least 8 characters"
                    className="h-10 pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(current => !current)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                  </button>
                </div>
                {mode === 'signup' && (
                  <p className="text-[11px] text-muted-foreground">
                    If email confirmation is enabled, new accounts receive a verification link before first sign-in.
                  </p>
                )}
              </div>
            )}

            {mode === 'reset' && (
              <div className="space-y-1.5">
                <Label htmlFor="auth-password-confirm">Confirm new password</Label>
                <Input
                  id="auth-password-confirm"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={event => setConfirmPassword(event.target.value)}
                  placeholder="Re-enter your new password"
                  className="h-10"
                />
              </div>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs leading-relaxed text-destructive"
              >
                {error}
              </p>
            )}

            {message && (
              <p
                role="status"
                className="flex items-start gap-2 rounded-md border border-success/35 bg-success/10 px-3 py-2.5 text-xs leading-relaxed text-foreground"
              >
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                <span>{message}</span>
              </p>
            )}

            <Button type="submit" disabled={busy} className="h-10 w-full">
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Please wait…
                </>
              ) : (
                <>
                  {copy.submit}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </Button>
          </form>
          )}

          <div className="mt-6 border-t border-border pt-5 text-center text-xs text-muted-foreground">
            {mode === 'reset' && resetNeedsLogout ? (
              <p>Your workspace stays locked until the recovery session is cleared.</p>
            ) : mode === 'reset' && message ? (
              <Link href="/login?reset=1" className="font-medium text-primary hover:underline">
                Go to sign in
              </Link>
            ) : mode === 'login' ? (
              <p>
                New to DataPilot?{' '}
                <Link href="/signup" className="font-medium text-foreground hover:text-primary hover:underline">
                  Create an account
                </Link>
              </p>
            ) : (
              <p>
                Already have an account?{' '}
                <Link href="/login" className="font-medium text-foreground hover:text-primary hover:underline">
                  Back to sign in
                </Link>
              </p>
            )}
          </div>
        </main>

        <footer className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span>Session managed by Supabase Auth</span>
          <Link href="/" className="hover:text-foreground">Back to home</Link>
        </footer>
      </div>

      {/* Desktop technical context panel */}
      <aside className="relative hidden flex-col justify-between overflow-hidden border-l border-border bg-sidebar p-10 lg:flex xl:p-14">
        <DotGrid />
        <div className="relative z-10 flex items-center justify-between">
          <span className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Protected workspace
          </span>
          <span className="font-mono text-[11px] text-muted-foreground">read-only · ast-validated</span>
        </div>

        <div className="relative z-10 max-w-md space-y-6">
          <div className="space-y-2">
            <h2 className="text-xl font-semibold tracking-[-0.02em] text-foreground">
              Private workspaces with database guardrails built in.
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Every query is validated with SQLGlot and executed read-only against your authorized database scope.
            </p>
          </div>

          <SqlCodeBlock
            sql={SHOWCASE_SQL}
            label="Illustrative query preview"
            dialect="sqlite"
            validated
          />

          <ul className="space-y-2.5 text-xs text-muted-foreground">
            <li className="flex items-center gap-2.5">
              <LockKeyhole className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span>Supabase SSR cookie sessions with server-side verification</span>
            </li>
            <li className="flex items-center gap-2.5">
              <KeyRound className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span>PostgreSQL passwords encrypted at rest (AES-256-GCM)</span>
            </li>
            <li className="flex items-center gap-2.5">
              <Database className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span>Isolated query history, saved queries, and personal dashboards</span>
            </li>
          </ul>
        </div>

        <div className="relative z-10 text-[11px] text-muted-foreground">
          Illustrative SQL example shown; authentication executes through Supabase Auth.
        </div>
      </aside>
    </div>
  )
}
