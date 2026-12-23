'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { AgentResponse } from '@/lib/types'

const client = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000, refetchOnWindowFocus: false } } })
const HistoryContext = createContext<{ history: AgentResponse[]; add: (item: AgentResponse) => void; clear: () => void } | null>(null)
const ConnectionContext = createContext<{ activeConnectionId: string; setActiveConnectionId: (id: string) => void } | null>(null)

const ACTIVE_CONN_KEY = 'datapilot-active-connection'

export function Providers({ children }: { children: ReactNode }) {
  const [history, setHistory] = useState<AgentResponse[]>([])
  const [activeConnectionId, setActiveIdState] = useState<string>('demo')
  useEffect(() => {
    const id = window.setTimeout(() => {
      const stored = localStorage.getItem(ACTIVE_CONN_KEY)
      if (stored && (stored === 'demo' || /^[0-9a-fA-F-]{36}$/.test(stored))) {
        setActiveIdState(stored)
      }
    }, 0)
    return () => window.clearTimeout(id)
  }, [])
  const add = useCallback((item: AgentResponse) => setHistory(previous => [item, ...previous].slice(0, 20)), [])
  const clear = useCallback(() => setHistory([]), [])
  const setActiveConnectionId = useCallback((id: string) => {
    setActiveIdState(previous => {
      if (previous !== id) setHistory([])
      return id
    })
    localStorage.setItem(ACTIVE_CONN_KEY, id)
  }, [])
  return (
    <QueryClientProvider client={client}>
      <ConnectionContext.Provider value={{ activeConnectionId, setActiveConnectionId }}>
        <HistoryContext.Provider value={{ history, add, clear }}>{children}</HistoryContext.Provider>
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
