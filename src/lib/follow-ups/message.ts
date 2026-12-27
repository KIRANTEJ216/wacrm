import { MAX_MESSAGE_LENGTH, MAX_TOPIC_LENGTH, type FollowUpStats } from './types'
import { formatCurrency } from '@/lib/currency'

const FALLBACK_NAME = 'there'
const FALLBACK_TOPIC = 'your enquiry'

/** One plain line: no links, breaks or placeholder braces from a chat may reach a sent message. */
export function cleanTopic(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  if (/https?:|www\./i.test(raw)) return ''
  const text = raw.replace(/[{}\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim()
  return Array.from(text).slice(0, MAX_TOPIC_LENGTH).join('').trim()
}

export function messageValues(name: string | null | undefined, topic: string): [string, string] {
  return [cleanTopic(name) || FALLBACK_NAME, cleanTopic(topic) || FALLBACK_TOPIC]
}

export function fillMessage(text: string, name: string | null | undefined, topic: string): string {
  const [n, t] = messageValues(name, topic)
  const filled = text.replace(/\{(name|topic)\}/g, (_, key) => (key === 'name' ? n : t))
  return Array.from(filled).slice(0, MAX_MESSAGE_LENGTH).join('')
}

export function formatAtRisk(atRisk: FollowUpStats['atRisk'], defaultCurrency: string): string {
  if (atRisk.length === 0) return formatCurrency(0, defaultCurrency)
  return atRisk.map((r) => formatCurrency(Number(r.value), r.currency)).join(' + ')
}
