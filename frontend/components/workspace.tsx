'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, BookmarkPlus, CheckCircle2, Clock3, Command, CornerDownLeft, RotateCcw, Send, ShieldCheck, Sparkles, Square, WandSparkles } from 'lucide-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '@/lib/api'
import { useHistory, useActiveConnection } from '@/components/providers'
import { QueryResults, SqlBlock } from '@/components/query-results'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import type { AgentResponse } from '@/lib/types'
import { formatNumber } from '@/lib/utils'

export const suggestions = [
  'How many customers are in each country?',
  'Which genres have the most tracks?',
  'What is total invoice revenue by country?',
  'Show the five longest tracks and their albums.',
]

function StatusBadge({ response }: { response: AgentResponse }) {
  const positive = response.status === 'completed'
  return <Badge className={positive ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : response.status === 'rejected' ? 'border-rose-500/30 bg-rose-500/10 text-rose-300' : 'border-amber-500/30 bg-amber-500/10 text-amber-300'}>{positive ? <CheckCircle2 size={12} /> : <ShieldCheck size={12} />}{response.status.replaceAll('_', ' ')}</Badge>
}

export function Workspace() {
  const queryClient = useQueryClient()
  const { history, add } = useHistory()
  const { activeConnectionId } = useActiveConnection()
  const [question, setQuestion] = useState('')
  const [error, setError] = useState('')
  const [saveNotice, setSaveNotice] = useState('')
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [lastQuestion, setLastQuestion] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  useEffect(() => {
    const preset = new URLSearchParams(window.location.search).get('q')
    if (!preset) return
    const id = window.setTimeout(() => setQuestion(preset.slice(0, 2000)), 0)
    return () => window.clearTimeout(id)
  }, [])
  const mutation = useMutation({
    mutationFn: ({ text, signal }: { text: string; signal: AbortSignal }) => (
      activeConnectionId === 'demo' ? api.ask(text, signal) : api.ask(text, signal, activeConnectionId)
    ),
    onSuccess: response => { add(response); setError(''); setSaveNotice(''); void queryClient.invalidateQueries({ queryKey: ['workspace-history'] }) },
    onError: err => { if (err instanceof DOMException && err.name === 'AbortError') return; setError(err instanceof ApiError ? err.message : 'The request could not be completed.') },
  })
  useEffect(() => {
    if (!mutation.isPending) return
    const started = Date.now()
    const reset = window.setTimeout(() => setElapsedSeconds(0), 0)
    const id = window.setInterval(() => setElapsedSeconds(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => { window.clearTimeout(reset); window.clearInterval(id) }
  }, [mutation.isPending])
  const saveQueryMutation = useMutation({
    mutationFn: (item: AgentResponse) => api.createSavedQuery({
      title: item.question.slice(0, 80),
      question: item.question,
      sql_text: item.sql,
      connection_id: activeConnectionId,
    }),
    onSuccess: () => { setSaveNotice('Saved to your Saved Queries library.'); void queryClient.invalidateQueries({ queryKey: ['saved-queries'] }) },
    onError: err => { setError(err instanceof ApiError ? err.message : 'Could not save query.') },
  })
  const latest = history[0]
  function send(text = question) {
    const trimmed = text.trim()
    if (!trimmed || mutation.isPending) return
    const controller = new AbortController()
    abortRef.current = controller
    setLastQuestion(trimmed)
    setQuestion('')
    setError('')
    mutation.mutate({ text: trimmed, signal: controller.signal })
  }
  function submit(event: FormEvent) { event.preventDefault(); send() }

  return <div>
    <div className="flex flex-wrap items-start justify-between gap-5"><div><div className="eyebrow mb-3 flex items-center gap-2"><Sparkles size={12} /> AI ANALYTICS</div><h1 className="page-title">Ask your data anything.</h1><p className="page-subtitle">From question to validated SQL to a clear answer, with guardrails at every step.</p></div><Badge className="mt-2 border-primary/30 bg-primary/10 text-primary"><ShieldCheck size={12} /> Guardrailed execution</Badge></div>
    <div className="mt-8 grid gap-6 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,.85fr)]">
      <div className="min-w-0 space-y-5">
        <section className="panel overflow-hidden"><div className="flex items-center gap-3 border-b border-border px-6 py-4"><div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary"><WandSparkles size={16} /></div><div><h2 className="text-sm font-semibold">Analytics conversation</h2><p className="text-[11px] text-muted-foreground">Answers reflect approved datasets only</p></div><span className="ml-auto text-[11px] text-muted-foreground">This session</span></div>
          <div className="min-h-[260px] max-h-[680px] space-y-6 overflow-y-auto p-6 scrollbar-thin" aria-live="polite">
            {!history.length && !mutation.isPending && <div className="flex min-h-[230px] flex-col items-center justify-center text-center"><div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10 text-primary"><Sparkles size={23} /></div><h3 className="text-lg font-semibold tracking-tight">Start with a question</h3><p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">Ask about customers, sales, artists, tracks, or any approved part of your connected database.</p></div>}
            {history.slice().reverse().map(item => <div key={item.request_id} className="space-y-4"><div className="ml-auto max-w-[88%] rounded-2xl rounded-tr-sm bg-secondary px-4 py-3 text-sm leading-6">{item.question}</div><div className="max-w-[96%] rounded-2xl rounded-tl-sm border border-border bg-background/40 px-5 py-4"><div className="mb-3 flex items-center gap-2"><div className="brand-mark !h-6 !w-6 !rounded-md"><Sparkles size={12} /></div><span className="text-xs font-semibold">DataPilot</span><StatusBadge response={item} /></div><p className="whitespace-pre-wrap text-sm leading-7">{item.answer}</p>{item.validation && !item.validation.allowed && <p className="mt-3 text-xs text-rose-300">SQL blocked by policy: {item.validation.violations.map(v => v.code).join(', ')}</p>}<div className="mt-3 flex items-center gap-3 text-[11px] text-muted-foreground"><span>{formatNumber(item.metrics.total_latency_ms)} ms</span><span>·</span><span>{item.agent.tool_call_count} tool calls</span>{item.metrics.fallback_count > 0 && <><span>·</span><span>{item.metrics.fallback_count} fallback{item.metrics.fallback_count === 1 ? '' : 's'}</span></>}</div></div></div>)}
            {mutation.isPending && <div className="flex items-center gap-3 rounded-xl border border-border bg-background/40 p-4 text-sm text-muted-foreground"><div className="h-4 w-4 animate-spin rounded-full border-2 border-primary/30 border-t-primary" /><span>Waiting for the agent response{elapsedSeconds > 0 ? ` (${elapsedSeconds}s)` : '…'}</span></div>}
          </div>
          <div className="border-t border-border p-4"><form onSubmit={submit}><label htmlFor="analytics-question" className="sr-only">Ask an analytics question</label><div className="rounded-xl border border-border bg-background/45 p-3 focus-within:border-primary/60"><textarea id="analytics-question" value={question} onChange={event => setQuestion(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send() } }} placeholder="Ask a question about your data..." maxLength={2000} rows={3} className="w-full resize-none border-0 bg-transparent px-2 py-1 text-sm outline-none placeholder:text-muted-foreground" /><div className="flex items-center justify-between gap-2 pt-2"><span className="hidden sm:flex items-center gap-1 text-[11px] text-muted-foreground"><CornerDownLeft size={12} /> Enter to send · Shift+Enter for a new line</span>{mutation.isPending ? <Button size="sm" variant="outline" type="button" onClick={() => abortRef.current?.abort()}><Square size={12} /> Cancel</Button> : <Button size="sm" disabled={!question.trim()} type="submit"><Send size={13} /> Ask DataPilot</Button>}</div></div></form>{error && <div role="alert" className="mt-3 flex items-center justify-between rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"><span>{error}</span><button onClick={() => send(lastQuestion)} className="flex items-center gap-1 font-semibold"><RotateCcw size={12} /> Retry</button></div>}</div>
        </section>
        {latest?.result && <QueryResults response={latest} />}
        {latest && latest.status === 'completed' && (
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant="outline" disabled={saveQueryMutation.isPending} onClick={() => { setSaveNotice(''); saveQueryMutation.mutate(latest) }}>
              <BookmarkPlus size={14} /> {saveQueryMutation.isPending ? 'Saving…' : 'Save query'}
            </Button>
            {saveNotice && <span role="status" className="text-xs text-emerald-300">{saveNotice}</span>}
          </div>
        )}
      </div>
      <div className="min-w-0 space-y-5"><section className="panel p-5"><div className="flex items-center gap-2"><Command size={15} className="text-primary" /><h2 className="text-sm font-semibold">Suggested questions</h2></div><p className="mt-1 text-xs text-muted-foreground">A quick starting point for exploration</p><div className="mt-5 space-y-2">{suggestions.map(text => <button key={text} onClick={() => setQuestion(text)} className="group flex w-full items-center justify-between gap-3 rounded-lg border border-border p-3 text-left text-xs leading-5 transition-colors hover:border-primary/40 hover:bg-secondary"><span>{text}</span><ArrowRight size={13} className="flex-none text-muted-foreground group-hover:text-primary" /></button>)}</div></section>
        <section className="panel p-5"><div className="flex items-center gap-2"><Clock3 size={15} className="text-primary" /><h2 className="text-sm font-semibold">Execution details</h2></div>{latest ? <div className="mt-5 space-y-5"><div className="grid grid-cols-2 gap-3"><div className="panel-soft p-3"><div className="tiny-label">Latency</div><div className="mt-2 text-lg font-semibold">{formatNumber(latest.metrics.total_latency_ms)} <span className="text-xs font-normal text-muted-foreground">ms</span></div></div><div className="panel-soft p-3"><div className="tiny-label">Provider</div><div className="mt-2 truncate text-sm font-semibold">{latest.metrics.provider_attempts.at(-1)?.provider || 'Not used'}</div></div></div><div className="space-y-2 text-xs"><div className="flex justify-between"><span className="text-muted-foreground">Model</span><span className="max-w-40 truncate">{latest.metrics.model_identifier || 'Unavailable'}</span></div><div className="flex justify-between"><span className="text-muted-foreground">Tokens in / out</span><span>{latest.metrics.input_tokens ?? '—'} / {latest.metrics.output_tokens ?? '—'}</span></div><div className="flex justify-between"><span className="text-muted-foreground">Estimated cost</span><span>{latest.metrics.estimated_cost_usd == null ? 'Unavailable' : `$${latest.metrics.estimated_cost_usd}`}</span></div><div className="flex justify-between"><span className="text-muted-foreground">SQL validation</span><span className={latest.validation?.allowed ? 'text-emerald-300' : 'text-muted-foreground'}>{latest.validation?.allowed ? 'Approved' : latest.validation ? 'Rejected' : 'Not run'}</span></div><div className="flex justify-between"><span className="text-muted-foreground">Repair attempts</span><span>{latest.agent.retry_count}</span></div></div>{latest.sql && <SqlBlock sql={latest.sql} />}{latest.metrics.provider_attempts.length > 1 && <div><div className="tiny-label mb-2">Provider route</div><div className="space-y-1">{latest.metrics.provider_attempts.map((attempt, index) => <div key={index} className="flex justify-between text-xs"><span>{attempt.provider} · {attempt.task}</span><span className={attempt.status === 'failed' ? 'text-rose-300' : 'text-emerald-300'}>{attempt.status}{attempt.reason ? ` · ${attempt.reason}` : ''}</span></div>)}</div></div>}</div> : <div className="mt-8 rounded-xl border border-dashed border-border px-5 py-8 text-center text-xs leading-6 text-muted-foreground">Run a query to inspect its validation, model routing, and performance.</div>}</section></div>
    </div>
  </div>
}
