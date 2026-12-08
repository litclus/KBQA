import { defineEventHandler } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { apiError, requireRouteParam } from '../../../../utils/core/http'
import { getAttachment, toPublic } from '../../../../utils/knowledge/attachments'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const fileId = requireRouteParam(event, 'fileId')
  const attachment = await getAttachment(user.id, fileId)
  if (!attachment) apiError('NOT_FOUND', '附件不存在', 404)
  return toPublic(attachment)
})
