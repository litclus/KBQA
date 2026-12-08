import { defineEventHandler } from 'h3'
import { serveSpa } from '../utils/core/spa'

export default defineEventHandler(serveSpa)
