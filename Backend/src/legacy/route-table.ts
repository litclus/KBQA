import { readdirSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

export type RouteSegment =
  | { type: 'static'; value: string }
  | { type: 'param'; name: string }
  | { type: 'catchall'; name: string }

export type LegacyRoute = {
  method: string
  pattern: string
  segments: RouteSegment[]
  file: string
  score: number
}

const METHOD_RE = /\.(get|post|put|patch|delete)\.ts$/

function findApiRoot(): string {
  const candidates = [
    resolve(process.cwd(), 'server/api'),
    resolve(process.cwd(), 'Backend/server/api'),
    resolve(process.cwd(), '../Backend/server/api')
  ]
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isDirectory()) return candidate
    } catch {
      // Try the next candidate.
    }
  }
  throw new Error('Cannot find server/api directory')
}

function walk(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) files.push(...walk(full))
    else if (METHOD_RE.test(entry)) files.push(full)
  }
  return files
}

function toSegments(relativePath: string): RouteSegment[] {
  const withoutSuffix = relativePath.replace(METHOD_RE, '')
  const parts = withoutSuffix.split(/[\\/]/).filter(Boolean)
  if (parts.at(-1) === 'index') parts.pop()
  return parts.map((part) => {
    if (part.startsWith('[...') && part.endsWith(']')) {
      return { type: 'catchall', name: part.slice(4, -1) }
    }
    if (part.startsWith('[') && part.endsWith(']')) {
      return { type: 'param', name: part.slice(1, -1) }
    }
    return { type: 'static', value: part }
  })
}

const scoreOf = (segments: RouteSegment[]) =>
  segments.reduce((score, segment) => {
    if (segment.type === 'static') return score + 4
    if (segment.type === 'param') return score + 2
    return score
  }, 0)

const apiRoot = findApiRoot()

export const legacyRoutes: LegacyRoute[] = walk(apiRoot)
  .map((file) => {
    const relativePath = relative(apiRoot, file).split(sep).join('/')
    const method = METHOD_RE.exec(relativePath)?.[1]?.toUpperCase()
    if (!method) throw new Error(`Cannot read method from ${relativePath}`)
    const segments = toSegments(relativePath)
    const pattern = `/api${segments.length ? `/${segments.map((s) => (s.type === 'static' ? s.value : s.type === 'param' ? `:${s.name}` : `*${s.name}`)).join('/')}` : ''}`
    return { method, pattern, segments, file, score: scoreOf(segments) }
  })
  .sort((a, b) => b.score - a.score || b.segments.length - a.segments.length)

export type RouteMatch = {
  route: LegacyRoute
  params: Record<string, string>
}

function matchSegments(
  route: LegacyRoute,
  parts: string[]
): Record<string, string> | null {
  const params: Record<string, string> = {}
  let index = 0
  for (const segment of route.segments) {
    if (segment.type === 'catchall') {
      params[segment.name] = parts.slice(index).map(decodeURIComponent).join('/')
      return params
    }
    const part = parts[index]
    if (part === undefined) return null
    if (segment.type === 'static') {
      if (part !== segment.value) return null
    } else {
      params[segment.name] = decodeURIComponent(part)
    }
    index += 1
  }
  return index === parts.length ? params : null
}

export function matchLegacyRoute(pathname: string, method: string): RouteMatch | null {
  const parts = pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean)
  if (parts[0] !== 'api') return null
  const rest = parts.slice(1)
  let methodMismatch = false
  for (const route of legacyRoutes) {
    const params = matchSegments(route, rest)
    if (!params) continue
    if (route.method !== method.toUpperCase()) {
      methodMismatch = true
      continue
    }
    return { route, params }
  }
  if (methodMismatch) throw Object.assign(new Error('Method not allowed'), { statusCode: 405 })
  return null
}
