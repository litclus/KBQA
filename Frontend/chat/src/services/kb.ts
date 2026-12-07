import { create } from 'zustand'

export type KbOption = {
  id: string
  name: string
}

type KbState = {
  kbs: KbOption[]
  selectedId: string | null
  loading: boolean
  load: () => Promise<void>
  select: (id: string) => void
}

const STORAGE_KEY = 'kbqa:selected-kb'

const readSelected = (): string | null => {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export const useKb = create<KbState>((set, get) => ({
  kbs: [],
  selectedId: readSelected(),
  loading: false,
  load: async () => {
    if (get().loading) return
    set({ loading: true })
    try {
      const response = await fetch('/api/kbs', { credentials: 'include' })
      if (!response.ok) return
      const body = (await response.json()) as { kbs?: KbOption[] }
      const kbs = Array.isArray(body.kbs) ? body.kbs : []
      const selected =
        get().selectedId && kbs.some((kb) => kb.id === get().selectedId)
          ? get().selectedId
          : kbs[0]?.id ?? null
      set({ kbs, selectedId: selected })
      if (selected) localStorage.setItem(STORAGE_KEY, selected)
    } finally {
      set({ loading: false })
    }
  },
  select: (id) => {
    set({ selectedId: id })
    try {
      localStorage.setItem(STORAGE_KEY, id)
    } catch {
      // Ignore storage failures.
    }
  },
}))

export const currentKbId = () => useKb.getState().selectedId
