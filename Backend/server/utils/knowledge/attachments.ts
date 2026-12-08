import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import { parseOffice, type FileTypeAlias, type SupportedFileType } from 'officeparser'
import { appPool } from '../core/db'
import { env } from '../config/env'
import { apiError } from '../core/http'

export type AttachmentStatus = 'parsed' | 'image' | 'failed'

export type AttachmentRow = {
  id: string
  user_id: string
  kb_id: string | null
  filename: string
  mime_type: string
  size_bytes: number
  sha256: string
  purpose: string | null
  text_content: string | null
  status: AttachmentStatus
  error: string | null
  created_at: Date
}

export type AttachmentPublic = {
  id: string
  type: 'file'
  filename: string
  mime_type: string
  size_bytes: number
  created_at: string
  status: AttachmentStatus
}

const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'log', 'yaml', 'yml', 'ini', 'conf',
  'html', 'htm', 'xml', 'css', 'js', 'jsx', 'ts', 'tsx', 'py', 'go', 'java', 'c', 'h',
  'cpp', 'cs', 'php', 'rb', 'rs', 'sql', 'sh', 'bash', 'ps1', 'toml', 'tex'
])

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'svg', 'avif'])

const OFFICE_FILE_TYPES: Record<string, SupportedFileType | FileTypeAlias> = {
  pdf: 'pdf',
  docx: 'docx',
  docm: 'docm',
  dotx: 'dotx',
  dotm: 'dotm',
  pptx: 'pptx',
  pptm: 'pptm',
  potx: 'potx',
  potm: 'potm',
  ppsx: 'ppsx',
  ppsm: 'ppsm',
  xlsx: 'xlsx',
  xlsm: 'xlsm',
  xltx: 'xltx',
  xltm: 'xltm',
  odt: 'odt',
  ott: 'ott',
  odp: 'odp',
  otp: 'otp',
  ods: 'ods',
  ots: 'ots',
  odg: 'odg',
  otg: 'otg',
  rtf: 'rtf',
  csv: 'csv',
  md: 'md',
  markdown: 'md',
  html: 'html',
  htm: 'html',
  epub: 'epub',
  tex: 'tex'
}

const MAX_TEXT_CHARS = Number(env('ATTACHMENT_MAX_TEXT_CHARS', '200000'))
const MAX_TEXT_ATTACHMENT_BYTES = Number(env('ATTACHMENT_MAX_TEXT_BYTES', '8388608'))

export const MAX_ATTACHMENT_BYTES = Number(env('ATTACHMENT_MAX_BYTES', '67108864'))

export const hashAttachment = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex')

const looksLikeText = (buffer: Buffer) => !buffer.subarray(0, 4096).includes(0)

export const isImageFile = (filename: string, mimeType: string) =>
  mimeType.startsWith('image/') || IMAGE_EXTS.has(extname(filename).slice(1).toLowerCase())

export type ParsedAttachment = {
  text: string | null
  status: AttachmentStatus
  error?: string
}

/**
 * Extract searchable text from an uploaded attachment. Office/PDF parsing is
 * delegated to officeparser; plain text and source files are read directly.
 * Images are stored for preview but have no text layer.
 */
export async function parseAttachment(
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<ParsedAttachment> {
  const ext = extname(filename).slice(1).toLowerCase()
  if (isImageFile(filename, mimeType)) {
    return { text: null, status: 'image' }
  }
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new Error(`附件超过 ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)}MB 限制`)
  }
  if (TEXT_EXTS.has(ext) || (!ext && looksLikeText(buffer))) {
    if (buffer.length > MAX_TEXT_ATTACHMENT_BYTES) {
      throw new Error('文本附件过大，请拆分后再上传')
    }
    return { text: buffer.toString('utf8').slice(0, MAX_TEXT_CHARS), status: 'parsed' }
  }

  const fileType = OFFICE_FILE_TYPES[ext]
  if (!fileType) {
    if (looksLikeText(buffer)) {
      return { text: buffer.toString('utf8').slice(0, MAX_TEXT_CHARS), status: 'parsed' }
    }
    throw new Error(`暂不支持解析 .${ext || '未知'} 文件，请转换为 PDF、DOCX、PPTX 或 XLSX`)
  }

  const ast = await parseOffice(buffer, { fileType, ocr: false })
  const converted = (await ast.to('text')) as string | { value?: string }
  const text = (typeof converted === 'string' ? converted : converted.value ?? '').slice(
    0,
    MAX_TEXT_CHARS
  )
  if (!text.trim()) {
    throw new Error('未能从附件中提取到文本，可能是扫描件或空文件')
  }
  return { text, status: 'parsed' }
}

export async function createAttachment(input: {
  userId: string
  kbId?: string | null
  filename: string
  mimeType: string
  purpose?: string | null
  buffer: Buffer
}): Promise<AttachmentPublic> {
  const parsed = await parseAttachment(input.buffer, input.filename, input.mimeType)
  const result = await appPool.query<AttachmentRow>(
    `INSERT INTO attachments
       (user_id, kb_id, filename, mime_type, size_bytes, sha256, purpose, content, text_content, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING id, user_id, kb_id, filename, mime_type, size_bytes, sha256, purpose,
               text_content, status, error, created_at`,
    [
      input.userId,
      input.kbId ?? null,
      input.filename,
      input.mimeType,
      input.buffer.length,
      hashAttachment(input.buffer),
      input.purpose ?? null,
      input.buffer,
      parsed.text,
      parsed.status
    ]
  )
  const row = result.rows[0]!
  return toPublic(row)
}

export const toPublic = (row: AttachmentRow): AttachmentPublic => ({
  id: row.id,
  type: 'file',
  filename: row.filename,
  mime_type: row.mime_type,
  size_bytes: row.size_bytes,
  created_at: row.created_at.toISOString(),
  status: row.status
})

export async function getAttachment(userId: string, id: string): Promise<AttachmentRow | null> {
  const result = await appPool.query<AttachmentRow>(
    `SELECT id, user_id, kb_id, filename, mime_type, size_bytes, sha256, purpose,
            text_content, status, error, created_at
       FROM attachments
      WHERE id = $1 AND user_id = $2`,
    [id, userId]
  )
  return result.rows[0] ?? null
}

export async function deleteAttachment(userId: string, id: string): Promise<boolean> {
  const result = await appPool.query(`DELETE FROM attachments WHERE id = $1 AND user_id = $2`, [
    id,
    userId
  ])
  return (result.rowCount ?? 0) > 0
}

/** Build the text block injected into the chat prompt for a set of file ids. */
export async function attachmentContext(
  userId: string,
  ids: string[],
  maxChars = Number(env('ATTACHMENT_CONTEXT_CHARS', '30000'))
): Promise<string> {
  if (ids.length === 0) return ''
  const result = await appPool.query<AttachmentRow>(
    `SELECT id, user_id, kb_id, filename, mime_type, size_bytes, sha256, purpose,
            text_content, status, error, created_at
       FROM attachments
      WHERE user_id = $1 AND id = ANY($2::uuid[])`,
    [userId, ids]
  )
  if (!result.rowCount) return ''
  const byId = new Map(result.rows.map((row) => [row.id, row]))
  const parts: string[] = []
  let used = 0
  for (const id of ids) {
    const row = byId.get(id)
    if (!row) continue
    const header = `--- 附件：${row.filename}（${row.mime_type || '未知类型'}，${row.size_bytes} 字节）---`
    const body =
      row.status === 'parsed' && row.text_content
        ? row.text_content
        : row.status === 'image'
          ? '[图片附件，已保存原图，未提取文字]'
          : `[附件解析失败：${row.error ?? '未知错误'}]`
    const block = `${header}\n${body}`
    if (used + block.length > maxChars) {
      parts.push(`${header}\n[内容过长，已截断]`)
      break
    }
    parts.push(block)
    used += block.length
  }
  return parts.join('\n\n')
}

export function assertAttachmentUpload(filename: string, size: number): void {
  if (!filename.trim()) apiError('VALIDATION_FAILED', '缺少文件名', 400)
  if (size <= 0) apiError('VALIDATION_FAILED', '附件为空', 400)
  if (size > MAX_ATTACHMENT_BYTES) {
    apiError(
      'VALIDATION_FAILED',
      `附件超过 ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)}MB 限制`,
      413
    )
  }
}
