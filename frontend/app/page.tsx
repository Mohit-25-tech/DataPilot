import Link from 'next/link'
import {
  Activity,
  ArrowRight,
  BarChart3,
  Database,
  ExternalLink,
  GitBranch,
  KeyRound,
  LockKeyhole,
  Network,
  ShieldCheck,
  Sparkles,
  Waypoints,
} from 'lucide-react'
import { BlurText } from '@/components/landing/blur-text'
import { BrandLogo } from '@/components/landing/brand-logo'
import { DotGrid } from '@/components/landing/dot-grid'
import { LandingNav } from '@/components/landing/landing-nav'
import { ProductPreview } from '@/components/landing/product-preview'
import { SpotlightCard } from '@/components/landing/spotlight-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

const REPO_URL = 'https://github.com/Mohit-25-tech/DataPilot'

const MCP_TOOLS = [
  'list_tables',
  'get_database_schema',
  'generate_sql',
  'validate_sql',
  'execute_safe_query',
  'ask_database',
]

const PIPELINE_STEPS = [
  { id: '01', title: 'Natural Language Question', detail: 'User prompt in the protected workspace' },
  { id: '02', title: 'Intent Classification', detail: 'Structured schema-validated routing' },
  { id: '03', title: 'MCP & Schema Discovery', detail: 'Policy-filtered tables and columns only' },
  { id: '04', title: 'SQL Generation', detail: 'Dialect-aware SQLite or PostgreSQL draft' },
  { id: '05', title: 'Guardrail Validation', detail: 'SQLGlot AST rules and allowlists' },
  { id: '06', title: 'Read-Only Execution', detail: 'Timeouts, row caps, read-only tx' },
  { id: '07', title: 'Analytical Results', detail: 'Tables, charts, CSV export, history' },
]

const SECURITY_CONTROLS = [
  {
    title: 'Read-only execution',
    detail: 'SQLite authorizer restrictions and PostgreSQL read-only transactions protect source databases.',
    icon: LockKeyhole,
  },
  {
    title: 'SQL AST validation',
    detail: 'SQLGlot parses every statement before execution to reject DDL, DML, multi-statement, and locking clauses.',
    icon: ShieldCheck,
  },
  {
    title: 'Database & table allowlists',
    detail: 'Only explicitly permitted schemas, tables, and columns are visible to the model and query executor.',
    icon: Database,
  },
  {
    title: 'Encrypted credentials',
    detail: 'User-configured PostgreSQL passwords are encrypted at rest with AES-256-GCM bound to the owner identity.',
    icon: KeyRound,
  },
  {
    title: 'SSRF & DNS protection',
    detail: 'Loopback, private, link-local, metadata, and internal app-database destinations are blocked before connecting.',
    icon: Network,
  },
  {
    title: 'User-level data isolation',
    detail: 'Connections, query history, saved queries, visualizations, and dashboards enforce owner checks and RLS.',
    icon: Waypoints,
  },
  {
    title: 'Authentication & authorization',
    detail: 'Supabase SSR sessions and server-verified JWTs guard protected pages and FastAPI endpoints.',
    icon: Sparkles,
  },
]

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-primary-foreground"
      >
        Skip to content
      </a>

      <LandingNav />

      <main id="main-content">
        {/* Hero */}
        <section className="relative overflow-hidden border-b border-border">
          <DotGrid />
          <div className="relative mx-auto max-w-6xl px-5 pb-16 pt-12 sm:px-6 sm:pb-20 sm:pt-14 lg:pt-16">
            <div className="max-w-3xl">
              <div className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                <span className="status-dot" aria-hidden="true" />
                Read-only SQL · SQLGlot AST · MCP tools
              </div>

              <h1 className="mt-5 text-[36px] font-semibold leading-[1.06] tracking-[-0.035em] text-foreground sm:text-[50px] lg:text-[56px]">
                <BlurText text="Ask your data." />
                <br className="hidden sm:inline" />{' '}
                <span className="text-primary">
                  <BlurText text="Trust the answer." delay={0.14} />
                </span>
              </h1>

              <p className="mt-5 max-w-2xl text-[15px] leading-relaxed text-muted-foreground sm:text-base">
                DataPilot turns natural-language questions into schema-aware, AST-validated, read-only SQLite and PostgreSQL queries—and shows every tool call, policy decision, and provider route behind the result.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Button size="lg" asChild>
                  <Link href="/signup">
                    Get Started
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
                <Button size="lg" variant="outline" asChild>
                  <a href="#how-it-works">See how it works</a>
                </Button>
              </div>
            </div>

            <div className="mt-12 sm:mt-14">
              <ProductPreview />
            </div>
          </div>
        </section>

        {/* Asymmetric Bento Feature Section */}
        <section id="features" className="mx-auto max-w-6xl px-5 py-20 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
            <div className="max-w-2xl">
              <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-primary">Capabilities</p>
              <h2 className="mt-2 text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">
                Built for inspectable database analytics.
              </h2>
            </div>
            <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
              Every capability below maps directly to the running FastAPI, LangGraph, MCP, and Next.js architecture.
            </p>
          </div>

          <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {/* Wide card: SQL Guardrails */}
            <SpotlightCard className="p-6 lg:col-span-2">
              <div className="flex h-full flex-col justify-between gap-6 lg:flex-row lg:items-center">
                <div className="max-w-md space-y-3">
                  <div className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface-2 text-primary">
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <h3 className="text-base font-semibold tracking-tight">SQL guardrails &amp; read-only execution</h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    Generated SQL is parsed with SQLGlot before running. Single-statement checks, table allowlists, row caps, statement timeouts, and read-only transactions protect both Chinook SQLite and connected PostgreSQL databases.
                  </p>
                </div>
                <div className="w-full max-w-xs shrink-0 space-y-2 rounded-md border border-border bg-background/70 p-3.5 font-mono text-[11px]">
                  {[
                    ['SELECT / WITH', 'allowed', 'text-success'],
                    ['DROP / DELETE', 'blocked', 'text-destructive'],
                    ['FOR UPDATE', 'blocked', 'text-destructive'],
                    ['row_limit', 'enforced', 'text-info'],
                  ].map(([rule, state, tone]) => (
                    <div key={rule} className="flex items-center justify-between border-b border-border/70 pb-1.5 last:border-b-0 last:pb-0">
                      <span className="text-foreground">{rule}</span>
                      <span className={tone}>{state}</span>
                    </div>
                  ))}
                </div>
              </div>
            </SpotlightCard>

            {/* Natural-language analytics */}
            <SpotlightCard className="p-6">
              <div className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface-2 text-primary">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              </div>
              <h3 className="mt-4 text-base font-semibold tracking-tight">Natural-language analytics</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                Ask analytical questions in plain English. Intent classification, schema context, and bounded SQL repair run inside a LangGraph workflow.
              </p>
              <div className="mt-4 flex flex-wrap gap-1.5">
                <Badge variant="outline">SQLite dialect</Badge>
                <Badge variant="outline">PostgreSQL dialect</Badge>
              </div>
            </SpotlightCard>

            {/* MCP-powered tools */}
            <SpotlightCard className="p-6">
              <div className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface-2 text-primary">
                <Network className="h-4 w-4" aria-hidden="true" />
              </div>
              <h3 className="mt-4 text-base font-semibold tracking-tight">MCP-powered database tools</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                Every schema read, validation pass, and query execution runs through schema-checked, allowlisted MCP tools with task-isolated context.
              </p>
              <div className="mt-4 flex flex-wrap gap-1.5">
                {MCP_TOOLS.map(tool => (
                  <code key={tool} className="rounded border border-border bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    {tool}
                  </code>
                ))}
              </div>
            </SpotlightCard>

            {/* Wide card: PostgreSQL + Dashboards split */}
            <SpotlightCard className="p-6 lg:col-span-2">
              <div className="grid h-full gap-6 sm:grid-cols-2">
                <div>
                  <div className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface-2 text-primary">
                    <Database className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 text-base font-semibold tracking-tight">PostgreSQL connections</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    Bring read-only PostgreSQL sources alongside the Chinook demo database. Passwords are encrypted with AES-256-GCM, TLS is required, and connection pools isolate each user.
                  </p>
                  <div className="mt-4 flex flex-wrap gap-1.5">
                    <Badge>require</Badge>
                    <Badge>verify-ca</Badge>
                    <Badge>verify-full</Badge>
                  </div>
                </div>
                <div className="border-t border-border pt-6 sm:border-l sm:border-t-0 sm:pl-6 sm:pt-0">
                  <div className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface-2 text-primary">
                    <BarChart3 className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 text-base font-semibold tracking-tight">Visualizations &amp; personal dashboards</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    Switch between table, KPI, bar, line, pie, and scatter views, export CSV, persist query history, save reusable queries, and organize private dashboards that re-validate on refresh.
                  </p>
                </div>
              </div>
            </SpotlightCard>
          </div>

          {/* 3-up hairline strip: Transparency, Routing, Observability */}
          <div className="mt-4 grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border md:grid-cols-3">
            {[
              {
                icon: Waypoints,
                title: 'Agent transparency',
                copy: 'Inspect executed graph nodes, tool call counts, repair attempts, SQL validation status, and sanitized step latencies—without exposing raw prompts or hidden reasoning.',
              },
              {
                icon: GitBranch,
                title: 'Multi-provider routing',
                copy: 'Route intent, SQL generation, and repair across Groq, Gemini, and OpenAI with structured output validation, bounded retries, and automatic fallback.',
              },
              {
                icon: Activity,
                title: 'Observability & evaluation',
                copy: 'Prometheus counters, OpenTelemetry spans, optional Langfuse tracing, and benchmark evaluation reports surface real latency, failure, and guardrail metrics.',
              },
            ].map(item => (
              <div key={item.title} className="bg-card p-6">
                <item.icon className="h-4 w-4 text-primary" aria-hidden="true" />
                <h3 className="mt-3 text-sm font-semibold">{item.title}</h3>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{item.copy}</p>
              </div>
            ))}
          </div>
        </section>

        {/* How DataPilot works — 7-stage accurate pipeline */}
        <section id="how-it-works" className="border-y border-border bg-card/40">
          <div className="mx-auto max-w-6xl px-5 py-20 sm:px-6">
            <div className="max-w-2xl">
              <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-primary">How it works</p>
              <h2 className="mt-2 text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">
                Seven explicit stages from question to answer.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                Every analytical request follows the same verifiable path inside the backend.
              </p>
            </div>

            <ol className="mt-10 grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
              {PIPELINE_STEPS.map(step => (
                <li key={step.id} className="flex flex-col justify-between bg-card p-5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-primary">{step.id}</span>
                    <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/60" aria-hidden="true" />
                  </div>
                  <div className="mt-5">
                    <h3 className="text-sm font-semibold text-foreground">{step.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{step.detail}</p>
                  </div>
                </li>
              ))}
              <li className="flex flex-col justify-between bg-surface-2/70 p-5">
                <span className="font-mono text-xs font-semibold text-muted-foreground">Policy</span>
                <div className="mt-5">
                  <h3 className="text-sm font-semibold text-foreground">Fail-closed by default</h3>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Invalid SQL, denied tables, or unauthenticated requests stop before reaching the database.
                  </p>
                </div>
              </li>
            </ol>
          </div>
        </section>

        {/* Security Foundation */}
        <section id="security" className="mx-auto max-w-6xl px-5 py-20 sm:px-6">
          <div className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:items-start">
            <div className="lg:sticky lg:top-24">
              <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-primary">Security architecture</p>
              <h2 className="mt-2 text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">
                Boundaries enforced on the server.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                DataPilot separates the Supabase application database from analytical data sources. Credentials, policy rules, and query limits never live in browser state.
              </p>
            </div>

            <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {SECURITY_CONTROLS.map(control => (
                <div key={control.title} className="flex items-start gap-3.5 px-5 py-4">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-surface-2 text-primary">
                    <control.icon className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-foreground">{control.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{control.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="border-t border-border bg-card/40">
          <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-5 py-16 sm:px-6 md:flex-row md:items-center">
            <div className="max-w-xl">
              <h2 className="text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">
                Start exploring your data safely.
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Create an account to query the Chinook demo database or connect a read-only PostgreSQL source.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button size="lg" asChild>
                <Link href="/signup">
                  Create account
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
              <Button size="lg" variant="outline" asChild>
                <Link href="/login">Sign in</Link>
              </Button>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-border bg-background">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-6 px-5 py-8 sm:flex-row sm:items-center sm:px-6">
          <div className="space-y-1">
            <BrandLogo size="sm" />
            <p className="text-xs text-muted-foreground">
              © {new Date().getFullYear()} DataPilot · Guardrailed natural-language analytics
            </p>
          </div>
          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
            <a href="#product" className="transition-colors hover:text-foreground">Product</a>
            <a href="#features" className="transition-colors hover:text-foreground">Features</a>
            <a href="#how-it-works" className="transition-colors hover:text-foreground">How it works</a>
            <a href="#security" className="transition-colors hover:text-foreground">Security</a>
            <Link href="/login" className="transition-colors hover:text-foreground">Login</Link>
            <Link href="/signup" className="transition-colors hover:text-foreground">Get Started</Link>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
            >
              GitHub
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
