'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createContext, useContext, useState, type ReactNode } from 'react'
import type { AgentResponse } from '@/lib/types'

const client = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000, refetchOnWindowFocus: false } } })
const HistoryContext = createContext<{ history: AgentResponse[]; add: (item: AgentResponse) => void } | null>(null)

export function Providers({ children }: { children: ReactNode }) {
  const [history, setHistory] = useState<AgentResponse[]>([])
  const add = (item: AgentResponse) => setHistory(previous => [item, ...previous].slice(0, 20))
  return <QueryClientProvider client={client}><HistoryContext.Provider value={{ history, add }}>{children}</HistoryContext.Provider></QueryClientProvider>
}

export function useHistory() {
  const context = useContext(HistoryContext)
  if (!context) throw new Error('History provider missing')
  return context
}
