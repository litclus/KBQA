import { env, intEnv } from '../shared/env'

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (!texts.length) return []
  const base = env('EMBEDDING_BASE_URL', 'http://models:8000/v1').replace(/\/$/, '')
  const model = env('EMBEDDING_MODEL', 'Qwen3-Embedding-0.6B')
  const dimensions = intEnv('EMBEDDING_DIM', 1024)
  const batchSize = intEnv('EMBED_BATCH_SIZE', 8)
  const vectors: number[][] = []

  for (let start = 0; start < texts.length; start += batchSize) {
    const batch = texts.slice(start, start + batchSize)
    const response = await fetch(`${base}/embeddings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        input: batch,
        input_type: 'document',
        dimensions
      }),
      signal: AbortSignal.timeout(180_000)
    })
    if (!response.ok) {
      throw new Error(`embedding service returned ${response.status}: ${await response.text()}`)
    }
    const data = (await response.json()) as {
      data?: Array<{ index: number; embedding: number[] }>
    }
    const sorted = [...(data.data ?? [])].sort((a, b) => a.index - b.index)
    if (sorted.length !== batch.length) throw new Error('embedding response size mismatch')
    vectors.push(...sorted.map((item) => item.embedding))
  }

  return vectors
}

export function vectorLiteral(vector: number[]): string {
  return `[${vector.map((value) => Number(value).toFixed(6)).join(',')}]`
}
