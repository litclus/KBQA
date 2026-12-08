import { createHash } from 'node:crypto'
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { ChatOpenAI } from '@langchain/openai'
import { HumanMessage, SystemMessage } from '@langchain/core/messages'
import type { Kb, Source } from '@kbqa/shared'
import { getProviderConfig } from '../config/providers'
import { env, intEnv } from '../config/env'
import { getJson, getKbVersion, setJson } from '../core/redis'
import { buildPrompt, embedQuery, rerank, searchKb, type SearchHit } from './rag'

export type RagEvent =
  | { type: 'sources'; sources: Source[] }
  | { type: 'token'; text: string }

export type RagInput = {
  query: string
  retrievalQuery?: string
  extraContext?: string
  history: string
  kb: Kb
  emit: (event: RagEvent) => void
  signal?: AbortSignal | null
}

type CachedAnswer = { answer: string; sources: Source[] }

const RagState = Annotation.Root({
  query: Annotation<string>(),
  retrievalQuery: Annotation<string>(),
  extraContext: Annotation<string>({ reducer: (_previous, next) => next, default: () => '' }),
  history: Annotation<string>(),
  kb: Annotation<Kb>(),
  hits: Annotation<SearchHit[]>({ reducer: (_previous, next) => next, default: () => [] }),
  sources: Annotation<Source[]>({ reducer: (_previous, next) => next, default: () => [] }),
  answer: Annotation<string>({ reducer: (_previous, next) => next, default: () => '' }),
  cached: Annotation<CachedAnswer | null>({
    reducer: (_previous, next) => next,
    default: () => null
  }),
  cacheKey: Annotation<string>({ reducer: (_previous, next) => next, default: () => '' }),
  emit: Annotation<(event: RagEvent) => void>({
    reducer: (_previous, next) => next,
    default: () => () => undefined
  }),
  signal: Annotation<AbortSignal | null>({
    reducer: (_previous, next) => next,
    default: () => null
  })
})

const answerCacheKey = async (kb: Kb, query: string, context: string): Promise<string> =>
  `kbqa:answer:${kb.id}:${await getKbVersion(kb.id)}:${env('CACHE_VERSION', '1')}:${createHash('sha1')
    .update(`${query}\n${context}`.trim().toLowerCase())
    .digest('hex')}`

const cacheEnabled = (kb: Kb) =>
  kb.settings?.cacheEnabled ?? env('CACHE_ENABLED', 'true') !== 'false'

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : (part as { text?: string }).text ?? ''))
      .join('')
  }
  return String(content ?? '')
}

async function lookupCache(state: typeof RagState.State) {
  if (state.history || !cacheEnabled(state.kb)) return {}
  const key = await answerCacheKey(state.kb, state.query, state.extraContext)
  const cached = await getJson<CachedAnswer>(key).catch(() => null)
  return { cacheKey: key, cached: cached ?? null }
}

async function emitCached(state: typeof RagState.State) {
  const cached = state.cached
  if (!cached) return {}
  state.emit({ type: 'sources', sources: cached.sources ?? [] })
  for (let offset = 0; offset < cached.answer.length; offset += 80) {
    if (state.signal?.aborted) break
    state.emit({ type: 'token', text: cached.answer.slice(offset, offset + 80) })
  }
  return { answer: cached.answer, sources: cached.sources ?? [] }
}

async function retrieve(state: typeof RagState.State) {
  if (state.signal?.aborted) return { hits: [], sources: [] }
  const vector = await embedQuery(state.retrievalQuery)
  const candidates = await searchKb(state.kb, state.retrievalQuery, vector)
  return { hits: candidates }
}

async function rerankHits(state: typeof RagState.State) {
  const hits = await rerank(
    state.retrievalQuery,
    state.hits,
    state.kb.settings?.rerankEnabled,
    state.kb.settings?.topK
  )
  const sources: Source[] = hits.map((hit) => ({
    chunkId: hit.chunkId,
    documentId: hit.documentId,
    title: hit.title,
    url: hit.url,
    path: hit.path,
    pageFrom: hit.pageFrom,
    pageTo: hit.pageTo,
    content: hit.content.slice(0, 1200),
    score: hit.score
  }))
  state.emit({ type: 'sources', sources })
  return { sources }
}

async function generate(state: typeof RagState.State) {
  const { hits, sources } = state
  if (!hits.length && !state.extraContext.trim()) {
    const answer = '知识库中没有找到足够信息来回答这个问题。'
    state.emit({ type: 'token', text: answer })
    return { answer }
  }

  const provider = await getProviderConfig('completions')
  if (!provider.apiKey) {
    throw new Error('未配置 Completions API Key，请在管理后台 API 配置中填写。')
  }
  const prompt = buildPrompt(
    state.history ? `对话历史：\n${state.history}\n\n当前问题：${state.query}` : state.query,
    hits,
    state.kb.settings?.systemPrompt,
    state.kb.settings?.answerLanguage,
    state.extraContext
  )
  const model = new ChatOpenAI({
    apiKey: provider.apiKey,
    model: state.kb.settings?.model?.trim() || provider.model || 'deepseek-chat',
    temperature: state.kb.settings?.temperature ?? 0.2,
    maxTokens: state.kb.settings?.maxTokens ?? intEnv('CHAT_MAX_TOKENS', 1600),
    configuration: {
      baseURL: provider.baseUrl || 'https://api.openai.com/v1',
      defaultHeaders: provider.session ? { 'x-opencode-session': provider.session } : undefined
    }
  })
  const stream = await model.stream(
    [new SystemMessage(prompt.system), new HumanMessage(prompt.user)],
    state.signal ? { signal: state.signal } : undefined
  )
  let answer = ''
  for await (const chunk of stream) {
    if (state.signal?.aborted) break
    const token = textOf(chunk.content)
    if (!token) continue
    answer += token
    state.emit({ type: 'token', text: token })
  }
  if (state.cacheKey && answer) {
    await setJson(
      state.cacheKey,
      { answer, sources },
      intEnv('ANSWER_CACHE_TTL', 3600)
    ).catch(() => undefined)
  }
  return { answer }
}

const graph = new StateGraph(RagState)
  .addNode('lookup', lookupCache)
  .addNode('emitCached', emitCached)
  .addNode('retrieve', retrieve)
  .addNode('rerank', rerankHits)
  .addNode('generate', generate)
  .addEdge(START, 'lookup')
  .addConditionalEdges('lookup', (state) => (state.cached ? 'emitCached' : 'retrieve'), {
    emitCached: 'emitCached',
    retrieve: 'retrieve'
  })
  .addEdge('retrieve', 'rerank')
  .addEdge('rerank', 'generate')
  .addEdge('emitCached', END)
  .addEdge('generate', END)
  .compile()

export async function runRagGraph(input: RagInput): Promise<{ answer: string; sources: Source[] }> {
  const result = await graph.invoke(
    {
      query: input.query,
      retrievalQuery: input.retrievalQuery?.trim() || input.query,
      extraContext: input.extraContext ?? '',
      history: input.history,
      kb: input.kb,
      hits: [],
      sources: [],
      answer: '',
      cached: null,
      cacheKey: '',
      emit: input.emit,
      signal: input.signal ?? null
    },
    input.signal ? { signal: input.signal } : undefined
  )
  return { answer: result.answer, sources: result.sources }
}
