import { defineEventHandler } from 'h3'
import { serveSpa } from '../utils/spa'

export default defineEventHandler(serveSpa)
