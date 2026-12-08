import { defineEventHandler } from 'h3'
import { requireUser } from '../../../../utils/security/auth'
import { apiError, requireRouteParam } from '../../../../utils/core/http'
import { deleteAttachment } from '../../../../utils/knowledge/attachments'

export default defineEventHandler(async (event) => {
  const user = await requireUser(event)
  const fileId = requireRouteParam(event, 'fileId')
  if (!(await deleteAttachment(user.id, fileId))) {
    apiError('NOT_FOUND', '附件不存在', 404)
  }
  return { id: fileId, type: 'file_deleted' }
})
