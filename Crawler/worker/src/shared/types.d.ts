declare module 'turndown-plugin-gfm' {
  import type TurndownService from 'turndown'
  export const gfm: TurndownService.Plugin
  export const tables: TurndownService.Plugin
  export const strikethrough: TurndownService.Plugin
  export const taskListItems: TurndownService.Plugin
}

declare module 'word-extractor' {
  interface ExtractedDocument {
    getBody(): string
  }
  export default class WordExtractor {
    extract(source: Buffer | string): Promise<ExtractedDocument>
  }
}

declare module 'robots-parser' {
  interface Robots {
    isAllowed(url: string, userAgent?: string): boolean | undefined
    getCrawlDelay(userAgent?: string): number | undefined
  }
  export default function robotsParser(url: string, contents: string): Robots
}
