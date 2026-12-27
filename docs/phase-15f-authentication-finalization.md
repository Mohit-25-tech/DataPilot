# Phase 15F — Authentication Finalization & Supabase Configuration

DataPilot uses **email/password authentication via existing Supabase Auth only** (no OAuth providers).

---

## 1. Code Changes (Implemented on `fix/phase-15f-authentication-finalization`)

- **Email verification → Login (no auto-login):**
  - `frontend/app/auth/callback/route.ts` clears any session created during email verification (`signOut({ scope: 'local' })`), deduplicates `Set-Cookie` headers so deletions override earlier set-cookies, sets `Cache-Control: no-store`, and redirects to `/login?verified=1`.
  - `frontend/components/auth-form.tsx` shows a clear verification notice on `/login?verified=1` and never auto-enters `/app` on signup even if a session is unexpectedly returned.
  - `backend/app/auth.py` rejects tokens whose Supabase `/auth/v1/user` payload explicitly contains `"email_confirmed_at": null`.
- **Cross-browser password recovery & strict recovery-session isolation:**
  - `frontend/lib/supabase/server.ts` exports `RECOVERY_COOKIE_NAME` (`datapilot_recovery`), `isRecoveryClaims()` (checks JWT `amr` claim for `method: "recovery"`), and `dedupeCookies()`. `authenticatedSession()` returns `isRecovery: true` whenever either the JWT `amr` claim or the `HttpOnly` server-set `datapilot_recovery=1` cookie indicates a recovery session.
  - `frontend/app/auth/callback/route.ts` supports the official cross-browser `token_hash` + `type=recovery` flow via `verifyOtp()` (no PKCE verifier required) **and** detects recovery on PKCE `code` exchanges via JWT `amr` claims even if `?next=/auth/reset-password` was stripped. Both set `datapilot_recovery=1` (`HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS, `Max-Age=3600`) and redirect strictly to `/auth/reset-password`.
  - `frontend/app/app/layout.tsx`, `frontend/app/login/page.tsx`, and `frontend/app/signup/page.tsx` redirect recovery sessions back to `/auth/reset-password`.
  - `frontend/app/auth/reset-password/page.tsx` redirects unauthenticated visitors to `/forgot-password?error=recovery_expired` and normal (non-recovery) sessions to `/app`.
  - `frontend/app/api/backend/[...path]/route.ts`, `frontend/app/api/dashboard/metrics/route.ts`, and `frontend/app/api/dashboard/evaluation/route.ts` return `403` for recovery sessions so workspace APIs cannot be accessed before completing password reset.
  - After `updateUser({ password })` succeeds, `frontend/components/auth-form.tsx` calls `POST /auth/logout` (clearing Supabase + `datapilot_recovery` cookies and client storage) and redirects to `/login?reset=1`.
  - No recovery tokens (`token_hash`, `code`, access/refresh tokens) are logged or exported to telemetry.
- **Post-login session initialization & account isolation:**
  - `frontend/components/auth-form.tsx` awaits `client.auth.getSession()` after `signInWithPassword` before navigating to `/app`.
  - `frontend/components/providers.tsx` creates a per-mount `QueryClient` instead of a module-level singleton.
  - `frontend/lib/query-retry.ts` retries transient post-login errors (`401`, `503`, `0`) up to 2 times (300 ms / 600 ms backoff) without retrying deterministic errors (`403`, `404`, `422`, `500`).
  - `frontend/components/overview.tsx` and `frontend/components/app-shell.tsx` use `retryTransientAuth` and display checking/skeleton states while retrying rather than flashing false `"Unavailable"` errors.
  - `frontend/components/app-shell.tsx` clears cached queries, session history, and connection/session storage whenever `userId` changes in the same browser tab.
- **Logout:**
  - `frontend/app/auth/logout/route.ts` preserves the direct `303 /` landing-page redirect, CSRF origin validation, `global` → `local` fallback, and also expires `datapilot_recovery`.

---

## 2. Manual Supabase Dashboard Configuration Required

Apply these settings manually in the **Supabase Dashboard → Authentication** (code changes alone cannot override Supabase project settings):

### A. URL Configuration (`Authentication → URL Configuration`)
- **Site URL (Production):**
  - `https://datapilot-ai.duckdns.org`
- **Additional Redirect URLs:**
  - `https://datapilot-ai.duckdns.org/auth/callback`
  - `https://datapilot-ai.duckdns.org/auth/callback?next=/auth/reset-password`
  - `http://localhost:3001/auth/callback`
  - `http://localhost:3001/auth/callback?next=/auth/reset-password`

### B. Email Verification Settings (`Authentication → Sign In / Providers → Email`)
- **Enable Email provider:** `ON`
- **Confirm email:** `ON` (required so unverified signups receive no active session)
- **Minimum password length:** `8` (matches DataPilot UI validation)

### C. Email Templates (`Authentication → Email Templates`)

> **Why `token_hash`?** The default `{{ .ConfirmationURL }}` uses PKCE/redirect parameters that break when a link is opened in a different browser/incognito window. Using `token_hash` with DataPilot's server-side `/auth/callback` (`verifyOtp`) works reliably across browsers, devices, and incognito windows without requiring the original browser's PKCE code verifier.

**1. Confirm signup template:**
```html
<h2>Confirm your DataPilot email</h2>
<p>Follow the link below to verify your email address, then sign in with your email and password:</p>
<p>
  <a href="{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=signup">
    Verify email address
  </a>
</p>
<p>If you did not create a DataPilot account, you can ignore this email.</p>
```

**2. Reset password template:**
```html
<h2>Reset your DataPilot password</h2>
<p>Follow the link below to choose a new password:</p>
<p>
  <a href="{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=recovery">
    Reset password
  </a>
</p>
<p>This link can only be used once and will expire shortly. If you did not request a reset, ignore this email.</p>
```

### D. Localhost Testing Note for Email Templates
- Because Supabase email templates use `{{ .SiteURL }}`, emails sent while **Site URL** is set to `https://datapilot-ai.duckdns.org` will point to production even when requested from `http://localhost:3001`.
- For local end-to-end email link testing, temporarily copy the email's `token_hash` & `type` onto `http://localhost:3001/auth/callback?token_hash=...&type=...` (or use a separate dev Supabase project with Site URL `http://localhost:3001`).

### E. SMTP & Email Rate-Limit Considerations
- Supabase's built-in email sender is strictly rate-limited (**typically ~2 emails/hour** and restricted delivery on free-tier projects) and is meant for development/testing only.
- For reliable production signup confirmation and password recovery delivery, configure a custom SMTP provider (e.g., Resend, Postmark, AWS SES) under **Authentication → SMTP Settings** and verify SPF/DKIM/DMARC records for your sending domain.
- Be aware that automated email link scanners (some corporate mail servers pre-fetch `GET` links) can consume one-time `token_hash` links; if users report immediate "expired/used" links, consider adding a manual confirmation interstitial page in a future enhancement.
