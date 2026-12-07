export interface ApiErrorBody {
  statusMessage?: string
  message?: string
  data?: {
    code?: string
    message?: string
    details?: unknown
  }
}

export class ApiError extends Error {
  status: number
  code: string
  details?: unknown
  constructor(status: number, message: string, code = 'INTERNAL', details?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

let refreshing: Promise<boolean> | null = null

async function refresh(): Promise<boolean> {
  if (!refreshing) {
    refreshing = fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include'
    })
      .then((response) => response.ok)
      .catch(() => false)
      .finally(() => {
        refreshing = null
      })
  }
  return refreshing
}

export async function api<T>(
  path: string,
  options: RequestInit & { retry?: boolean } = {}
): Promise<T> {
  const headers = new Headers(options.headers)
  if (options.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }
  const response = await fetch(`/api${path}`, {
    ...options,
    headers,
    credentials: 'include'
  })

  if (response.status === 401 && options.retry !== false && !path.startsWith('/auth/')) {
    if (await refresh()) return api<T>(path, { ...options, retry: false })
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as ApiErrorBody
    const code = body.data?.code ?? 'INTERNAL'
    const message =
      body.data?.message || body.message || body.statusMessage || '请求失败'
    throw new ApiError(response.status, message, code, body.data?.details)
  }

  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}
