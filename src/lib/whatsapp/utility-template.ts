import type { MessageTemplate } from '@/types'
import { extractTemplateVariables } from './template-validators'

export interface TemplateNeeds {
  /** How many body variables we can fill. */
  max: number
  /** Fewer would leave out something the message is useless without. */
  min?: number
  header?: 'document'
}

export const bodyVariableCount = (template: Pick<MessageTemplate, 'body_text'>) =>
  extractTemplateVariables(template.body_text).length

/** Only approved templates whose every variable we can fill, so a send never fails at Meta. */
export function utilityTemplateFits(template: MessageTemplate, needs: TemplateNeeds): boolean {
  if (template.status !== 'APPROVED') return false
  if (needs.header) {
    if (template.header_type !== needs.header) return false
  } else if (template.header_type === 'text' && extractTemplateVariables(template.header_content ?? '').length > 0) {
    return false
  }
  const needsButtonValue = (template.buttons ?? []).some(
    (b) => b.type === 'COPY_CODE' || (b.type === 'URL' && b.url.includes('{{')),
  )
  if (needsButtonValue) return false
  const count = bodyVariableCount(template)
  return count <= needs.max && count >= (needs.min ?? 0)
}
