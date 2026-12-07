import type { Block, ChunkingConfig, DocumentAst, Section } from '@kbqa/shared'

export interface ContentSection {
  section: Section
  parentIndex: number | null
  index: number
  content: string
}

export interface ContentChunk {
  sectionIndex: number
  index: number
  content: string
  tokenCount: number
  pageFrom?: number
  pageTo?: number
  hash: string
}

function blockText(block: Block): string {
  return (block.markdown ?? block.text).trim()
}

function blocksContent(blocks: Block[]): string {
  return blocks.map(blockText).filter(Boolean).join('\n\n')
}

function splitLongText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text]
  const paragraphs = text.split(/\n{2,}/)
  const result: string[] = []
  let buffer = ''
  for (const paragraph of paragraphs) {
    if (paragraph.length > maxChars) {
      if (buffer) {
        result.push(buffer.trim())
        buffer = ''
      }
      for (let index = 0; index < paragraph.length; index += maxChars) {
        result.push(paragraph.slice(index, index + maxChars).trim())
      }
      continue
    }
    if ((buffer + '\n\n' + paragraph).length > maxChars && buffer) {
      result.push(buffer.trim())
      buffer = paragraph
    } else {
      buffer = buffer ? `${buffer}\n\n${paragraph}` : paragraph
    }
  }
  if (buffer.trim()) result.push(buffer.trim())
  return result.filter(Boolean)
}

export function flattenSections(ast: DocumentAst): ContentSection[] {
  const result: ContentSection[] = []
  const walk = (nodes: Section[], parentIndex: number | null) => {
    for (const node of nodes) {
      const content = blocksContent(node.blocks)
      const currentIndex = result.length
      if (content) {
        result.push({
          section: node,
          parentIndex,
          index: currentIndex,
          content
        })
      }
      walk(node.children, content ? currentIndex : parentIndex)
    }
  }
  walk(ast.sections, null)
  return result
}

export function buildChunks(sections: ContentSection[], config: ChunkingConfig): ContentChunk[] {
  const chunks: ContentChunk[] = []
  for (const item of sections) {
    const content = item.content.trim()
    if (!content) continue
    const pieces = splitLongText(content, config.maxSectionChars)
    let carried = ''
    for (const piece of pieces) {
      const merged = carried ? `${carried}\n\n${piece}` : piece
      if (merged.length < config.minSectionChars && pieces.length > 1) {
        carried = merged
        continue
      }
      chunks.push({
        sectionIndex: item.index,
        index: chunks.length,
        content: merged.trim(),
        tokenCount: Math.ceil(merged.length / 1.7),
        pageFrom: item.section.pageFrom,
        pageTo: item.section.pageTo,
        hash: ''
      })
      carried = config.overlapBlocks > 0 ? merged.slice(-Math.min(240, merged.length)) : ''
    }
    if (carried && chunks.length) {
      const last = chunks[chunks.length - 1]!
      if (last.sectionIndex === item.index && !last.content.endsWith(carried)) {
        last.content = `${last.content}\n\n${carried}`.trim()
      }
    }
  }
  return chunks
}
