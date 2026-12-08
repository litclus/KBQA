import { Module } from '@nestjs/common'
import { CrawlController } from './crawl.controller'
import { KbCrawlController } from './kbs-crawl.controller'

@Module({ controllers: [CrawlController, KbCrawlController] })
export class CrawlModule {}
