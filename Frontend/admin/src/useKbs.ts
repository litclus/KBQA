import { useEffect, useState } from 'react'
import { api, ApiError } from './api'
import { toast } from './toast'

export type Kb = {
  id: string
  slug: string
  name: string
  description?: string | null
  schemaName: string
  roleName: string
  status: string
  settings?: Record<string, unknown>
}

export function useKbs() {
  const [kbs, setKbs] = useState<Kb[]>([])
  const [loading, setLoading] = useState(true)
  const load = async () => {
    setLoading(true)
    try {
      const result = await api<{ kbs: Kb[] }>('/kbs')
      setKbs(result.kbs)
    } catch (error) {
      toast(error instanceof ApiError ? error.message : '加载知识库失败', 'error')
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    void load()
  }, [])
  return { kbs, loading, load, setKbs }
}

export const errorMessage = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback
