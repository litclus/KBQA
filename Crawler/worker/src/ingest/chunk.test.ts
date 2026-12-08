import { describe, expect, it } from 'vitest'
import { documentAstSchema, chunkingConfigSchema } from '@kbqa/shared'
import { buildChunks, flattenSections } from './chunk'

function ast(blocks: Array<{ text: string }>) {
  return documentAstSchema.parse({
    title: 'Test',
    sourceType: 'html',
    status: 'ok',
    sections: [
      {
        level: 1,
        heading: 'Chapter',
        path: 'Chapter',
        blocks: blocks.map((block) => ({ type: 'paragraph', text: block.text })),
        children: []
      }
    ],
    metadata: {}
  })
}

describe('section-aware chunking', () => {
  it('keeps a short section as one chunk', () => {
    const sections = flattenSections(ast([{ text: 'Short section.' }]))
    const chunks = buildChunks(sections, chunkingConfigSchema.parse({ maxSectionChars: 2400 }))
    expect(chunks).toHaveLength(1)
    expect(chunks[0]?.content).toContain('Short section')
  })

  it('splits an oversized section at paragraph boundaries', () => {
    const paragraph = 'A'.repeat(700)
    const sections = flattenSections(ast([{ text: paragraph }, { text: paragraph }, { text: paragraph }]))
    const chunks = buildChunks(sections, chunkingConfigSchema.parse({ maxSectionChars: 1000 }))
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.content.length).toBeLessThanOrEqual(1700)
  })
})
