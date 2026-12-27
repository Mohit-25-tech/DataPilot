'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { AgentResponse } from '@/lib/types'

const createQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000, refetchOnWindowFocus: false } } })
export const ACTIVE_CONN_KEY = 'datapilot-active-connection'
export const SESSION_KEY = 'datapilot-conversation-session'
export const LAST_USER_KEY = 'datapilot-last-user-id'

function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

const HistoryContext = createContext<{
  history: AgentResponse[]
  add: (item: AgentResponse) => void
  clear: () => void
  conversationId: string
  resetConversation: () => string
} | null>(null)
const ConnectionContext = createContext<{ activeConnectionId: string; setActiveConnectionId: (id: string) => void } | null>(null)

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(createQueryClient)
  const [history, setHistory] = useState<AgentResponse[]>([])
  const [conversationId, setConversationId] = useState<string>(() => createSessionId())
  const [activeConnectionId, setActiveIdState] = useState<string>('demo')
  useEffect(() => {
    const id = window.setTimeout(() => {
      const stored = localStorage.getItem(ACTIVE_CONN_KEY)
      if (stored && (stored === 'demo' || /^[0-9a-fA-F-]{36}$/.test(stored))) {
        setActiveIdState(stored)
      }
      const savedSession = sessionStorage.getItem(SESSION_KEY)
      if (savedSession && /^[A-Za-z0-9_-]{1,64}$/.test(savedSession)) {
        setConversationId(savedSession)
      } else {
        const fresh = createSessionId()
        sessionStorage.setItem(SESSION_KEY, fresh)
        setConversationId(fresh)
      }
    }, 0)
    return () => window.clearTimeout(id)
  }, [])
  const add = useCallback((item: AgentResponse) => setHistory(previous => [item, ...previous].slice(0, 20)), [])
  const clear = useCallback(() => setHistory([]), [])
  const resetConversation = useCallback(() => {
    const fresh = createSessionId()
    sessionStorage.setItem(SESSION_KEY, fresh)
    setConversationId(fresh)
    setHistory([])
    return fresh
  }, [])
  const setActiveConnectionId = useCallback((id: string) => {
    setActiveIdState(previous => {
      if (previous !== id) {
        setHistory([])
        const fresh = createSessionId()
        sessionStorage.setItem(SESSION_KEY, fresh)
        setConversationId(fresh)
      }
      return id
    })
    localStorage.setItem(ACTIVE_CONN_KEY, id)
  }, [])
  return (
    <QueryClientProvider client={client}>
      <ConnectionContext.Provider value={{ activeConnectionId, setActiveConnectionId }}>
        <HistoryContext.Provider value={{ history, add, clear, conversationId, resetConversation }}>
          {children}
        </HistoryContext.Provider>
      </ConnectionContext.Provider>
    </QueryClientProvider>
  )
}

export function useHistory() {
  const context = useContext(HistoryContext)
  if (!context) throw new Error('History provider missing')
  return context
}

export function useActiveConnection() {
  const context = useContext(ConnectionContext)
  if (!context) return { activeConnectionId: 'demo', setActiveConnectionId: () => undefined }
  return context
}
