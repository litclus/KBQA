import { defineEventHandler } from 'h3'
import { requireUser } from '../utils/auth'

export default defineEventHandler(async (event) => {
  await requireUser(event)
  return {
    object: 'list',
    data: [{ id: 'kbqa', object: 'model', owned_by: 'kbqa' }]
  }
})
