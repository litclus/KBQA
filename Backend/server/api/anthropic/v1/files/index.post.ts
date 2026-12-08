import { defineEventHandler, getHeader, readMultipartFormData } from 'h3'
import { assertSameOrigin, requireUser } from '../../../../utils/security/auth'
import { apiError } from '../../../../utils/core/http'
import {
  assertAttachmentUpload,
  createAttachment
} from '../../../../utils/knowledge/attachments'

export default defineEventHandler(async (event) => {
  assertSameOrigin(event)
  const user = await requireUser(event)
  const parts = (await readMultipartFormData(event)) ?? []
  const file = parts.find((part) => part.name === 'file' && part.data)
  if (!file?.data) apiError('VALIDATION_FAILED', '缺少上传文件', 400)

  const filename = (file.filename || 'attachment').trim()
  const mimeType = file.type || 'application/octet-stream'
  assertAttachmentUpload(filename, file.data.length)

  const purpose = parts.find((part) => part.name === 'purpose')?.data.toString('utf8') ?? null
  const kbId = getHeader(event, 'x-kbqa-kb') || null

  try {
    const attachment = await createAttachment({
      userId: user.id,
      kbId,
      filename,
      mimeType,
      purpose,
      buffer: Buffer.from(file.data)
    })
    return attachment
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[attachments] parse failed', filename, message)
    apiError('VALIDATION_FAILED', `附件解析失败：${message}`, 400)
  }
})
