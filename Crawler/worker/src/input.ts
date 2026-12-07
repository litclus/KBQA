import type { Redis } from 'ioredis'
import { crawlInputSchema, type CrawlInput } from '@kbqa/shared'

export class InputReader {
  private lastId = '0-0'

  constructor(
    private readonly redis: Redis,
    private readonly jobId: string
  ) {}

  async next(
    match: (input: CrawlInput) => boolean,
    timeoutMs: number
  ): Promise<CrawlInput | null> {
    const stream = `kbqa:crawl:input:${this.jobId}`
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
      const result = (await this.redis.xread(
        'BLOCK',
        1000,
        'STREAMS',
        stream,
        this.lastId
      )) as unknown as Array<[string, Array<[string, string[]]>]> | null

      if (!result) continue

      for (const [, messages] of result) {
        for (const [id, fields] of messages) {
          this.lastId = id
          const raw = fields[1]
          if (!raw) continue
          let parsed: CrawlInput
          try {
            parsed = crawlInputSchema.parse(JSON.parse(raw))
          } catch {
            continue
          }
          if (parsed.type === 'job.cancel' || match(parsed)) return parsed
        }
      }
    }

    return null
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
