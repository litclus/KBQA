export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, message: string, code = 'INTERNAL') {
    super(message)
    this.status = status
    this.code = code
  }
}

type Options = RequestInit & { retry?: boolean }

export async function api<T>(path: string, options: Options = {}): Promise<T> {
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
    const refreshed = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include'
    }).catch(() => null)
    if (refreshed?.ok) return api<T>(path, { ...options, retry: false })
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      data?: { code?: string; message?: string }
      message?: string
      statusMessage?: string
    }
    throw new ApiError(
      response.status,
      body.data?.message || body.message || body.statusMessage || '请求失败',
      body.data?.code || 'INTERNAL'
    )
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}
