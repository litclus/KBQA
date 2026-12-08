import { JSDOM } from 'jsdom'
import { Readability } from '@mozilla/readability'
import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'
import mammoth from 'mammoth'
import WordExtractor from 'word-extractor'
import * as XLSX from 'xlsx'
import type { Block, DocumentAst, Section } from '@kbqa/shared'

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-'
})
turndown.use(gfm)

function section(level: number, heading: string, path: string): Section {
  return { level, heading, path, blocks: [], children: [] }
}

function blockFromHtml(html: string, type: Block['type'], page?: number): Block | null {
  const markdown = turndown.turndown(html).trim()
  if (!markdown) return null
  const text = markdown.replace(/[#*_`>\[\]]/g, '').trim()
  return { type, text, markdown, page }
}

function walkHtml(node: ParentNode, root: Section, stack: Section[], title: string): void {
  for (const child of Array.from(node.children)) {
    const tag = child.tagName.toLowerCase()
    if (['script', 'style', 'nav', 'footer', 'aside', 'form', 'noscript', 'template'].includes(tag)) continue

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1))
      const heading = (child.textContent ?? '').trim()
      if (!heading) continue
      while (stack.length > 1 && stack[stack.length - 1]!.level >= level) stack.pop()
      const parent = stack[stack.length - 1] ?? root
      const path = parent.level === 0 ? heading : `${parent.path} > ${heading}`
      const next = section(level, heading, path)
      parent.children.push(next)
      stack.push(next)
      continue
    }

    if (['p', 'ul', 'ol', 'table', 'pre', 'blockquote', 'figure'].includes(tag)) {
      const block = blockFromHtml(child.outerHTML, tag === 'table' ? 'table' : tag === 'pre' ? 'code' : tag === 'blockquote' ? 'quote' : tag === 'figure' ? 'figure' : tag === 'ul' || tag === 'ol' ? 'list' : 'paragraph')
      if (block) (stack[stack.length - 1] ?? root).blocks.push(block)
      continue
    }

    walkHtml(child, root, stack, title)
  }
}

export function sectionizeHtml(html: string, url: string): DocumentAst {
  const dom = new JSDOM(html, { url })
  const article = new Readability(dom.window.document).parse()
  const title = article?.title || dom.window.document.title || url
  const contentHtml = article?.content ?? dom.window.document.body?.innerHTML ?? ''
  const contentDom = new JSDOM(`<body>${contentHtml}</body>`, { url })
  const root = section(0, title, title)
  walkHtml(contentDom.window.document.body, root, [root], title)

  if (!root.children.length && !root.blocks.length) {
    const fallback = (article?.textContent ?? dom.window.document.body?.textContent ?? '').trim()
    if (fallback) root.blocks.push({ type: 'paragraph', text: fallback })
  }

  return {
    title,
    sourceType: 'html',
    sourceUrl: url,
    status: root.children.length || root.blocks.length ? 'ok' : 'empty',
    sections: root.children.length ? root.children : [root],
    metadata: { excerpt: article?.excerpt ?? '' }
  }
}

export function sectionizeText(text: string, title: string, sourceType: DocumentAst['sourceType'], sourceUrl?: string): DocumentAst {
  const root = section(0, title, title)
  const stack: Section[] = [root]
  let current = root
  let paragraph: string[] = []

  const flush = () => {
    const content = paragraph.join('\n').trim()
    paragraph = []
    if (!content) return
    for (const chunk of content.split(/\n{2,}/)) {
      if (chunk.trim()) current.blocks.push({ type: 'paragraph', text: chunk.trim() })
    }
  }

  for (const line of text.split(/\r?\n/)) {
    const match = /^(#{1,6})\s+(.+)$/.exec(line.trim())
    if (match) {
      flush()
      const level = match[1]!.length
      const heading = match[2]!.trim()
      while (stack.length > 1 && stack[stack.length - 1]!.level >= level) stack.pop()
      const parent = stack[stack.length - 1] ?? root
      const path = parent.level === 0 ? heading : `${parent.path} > ${heading}`
      const next = section(level, heading, path)
      parent.children.push(next)
      stack.push(next)
      current = next
    } else {
      paragraph.push(line)
    }
  }
  flush()

  return {
    title,
    sourceType,
    sourceUrl,
    status: root.children.length || root.blocks.length ? 'ok' : 'empty',
    sections: root.children.length ? root.children : [root],
    metadata: {}
  }
}

export async function sectionizeDocx(buffer: Buffer, title: string, sourceUrl?: string): Promise<DocumentAst> {
  const result = await mammoth.convertToHtml({ buffer })
  const ast = sectionizeHtml(result.value, sourceUrl ?? title)
  return { ...ast, title, sourceType: 'docx', sourceUrl }
}

export async function sectionizeDoc(buffer: Buffer, title: string, sourceUrl?: string): Promise<DocumentAst> {
  const extractor = new WordExtractor()
  const document = await extractor.extract(buffer)
  return sectionizeText(document.getBody(), title, 'doc', sourceUrl)
}

export function sectionizeXlsx(buffer: Buffer, title: string, sourceUrl?: string): DocumentAst {
  const workbook = XLSX.read(buffer, { type: 'buffer' })
  const root = section(0, title, title)
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName]
    if (!sheet) continue
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false })
    if (!rows.length) continue
    const width = Math.max(...rows.map((row) => row.length))
    const lines = rows.map(
      (row) =>
        '| ' +
        Array.from({ length: width }, (_, index) => String(row[index] ?? '').replace(/\|/g, '\\|')).join(' | ') +
        ' |'
    )
    const markdown = [`| ${Array.from({ length: width }, (_, index) => `列${index + 1}`).join(' | ')} |`, `| ${Array.from({ length: width }, () => '---').join(' | ')} |`, ...lines].join('\n')
    const sheetSection = section(1, sheetName, `${title} > ${sheetName}`)
    sheetSection.blocks.push({ type: 'table', text: markdown, markdown })
    root.children.push(sheetSection)
  }
  return {
    title,
    sourceType: 'xlsx',
    sourceUrl,
    status: root.children.length ? 'ok' : 'empty',
    sections: root.children,
    metadata: { sheets: workbook.SheetNames }
  }
}

export function validateAst(ast: DocumentAst): DocumentAst {
  return ast
}
