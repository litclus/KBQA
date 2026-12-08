import { defineEventHandler } from 'h3'
import { requireUser } from '../utils/security/auth'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  return {
    object: 'list',
    data: [{ id: 'kbqa', object: 'model', owned_by: 'kbqa' }]
  }
})
