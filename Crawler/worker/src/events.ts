import type { Redis } from 'ioredis'
import type { CrawlEvent } from '@kbqa/shared'

export class EventBus {
  constructor(
    private readonly redis: Redis,
    private readonly jobId: string
  ) {}

  async emit(event: { type: string } & Record<string, unknown>): Promise<void> {
    const payload = {
      jobId: this.jobId,
      at: new Date().toISOString(),
      ...event
    } as unknown as CrawlEvent
    const json = JSON.stringify(payload)
    await this.redis.xadd(
      `kbqa:crawl:events:${this.jobId}`,
      'MAXLEN',
      '~',
      '1000',
      '*',
      'data',
      json
    )
    await this.redis.publish(`kbqa:crawl:events:${this.jobId}`, json)
  }
}

export async function enqueueIngest(
  redis: Redis,
  payload: { pageId: string; jobId: string; kbId: string }
): Promise<void> {
  await redis.xadd(
    'kbqa:ingest:jobs',
    'MAXLEN',
    '~',
    '5000',
    '*',
    'data',
    JSON.stringify(payload)
  )
}
