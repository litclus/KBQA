import { create } from 'zustand'

export type ToastTone = 'info' | 'success' | 'error'

type ToastItem = {
  id: number
  message: string
  tone: ToastTone
}

type ToastState = {
  items: ToastItem[]
  push: (message: string, tone?: ToastTone) => void
  remove: (id: number) => void
}

let sequence = 0

export const useToastStore = create<ToastState>((set) => ({
  items: [],
  push: (message, tone = 'info') => {
    const id = ++sequence
    set((state) => ({ items: [...state.items, { id, message, tone }] }))
    window.setTimeout(() => {
      set((state) => ({ items: state.items.filter((item) => item.id !== id) }))
    }, 4000)
  },
  remove: (id) => set((state) => ({ items: state.items.filter((item) => item.id !== id) }))
}))

export const toast = (message: string, tone: ToastTone = 'info') =>
  useToastStore.getState().push(message, tone)

export const ToastHost = () => {
  const items = useToastStore((state) => state.items)
  const remove = useToastStore((state) => state.remove)
  return (
    <div className="toast-host" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className="toast" onClick={() => remove(item.id)}>
          {item.message}
        </div>
      ))}
    </div>
  )
}
