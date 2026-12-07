import { ref } from 'vue'

export type ToastTone = 'info' | 'success' | 'error'

export interface Toast {
  id: number
  message: string
  tone: ToastTone
}

export const toasts = ref<Toast[]>([])
let sequence = 0

export function dismissToast(id: number): void {
  toasts.value = toasts.value.filter((toast) => toast.id !== id)
}

export function notify(message: string, tone: ToastTone = 'info', ttl = 4000): void {
  const id = ++sequence
  toasts.value.push({ id, message, tone })
  if (ttl > 0) window.setTimeout(() => dismissToast(id), ttl)
}
