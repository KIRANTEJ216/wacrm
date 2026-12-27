import { INDIAMART_TYPES, type LeadSourceSettings } from './types'

/** Error codes are keys under `LeadSources.errors` in the message files. */
export type Checked<T> = { ok: true; value: T } | { ok: false; error: string }

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const text = (raw: unknown) => (typeof raw === 'string' && raw.trim() ? raw.trim() : null)
const strings = (raw: unknown) => (Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [])

export function parseSourceSettings(body: Record<string, unknown> | null): Checked<LeadSourceSettings> {
  if (!body) return { ok: false, error: 'settingsInvalid' }
  const pipelineId = text(body.pipeline_id)
  const stageId = text(body.stage_id)
  if (!!pipelineId !== !!stageId) return { ok: false, error: 'stageRequired' }
  if ([pipelineId, stageId].some((id) => id && !UUID.test(id))) return { ok: false, error: 'settingsInvalid' }
  const template = text(body.template_name)
  if (body.auto_reply === true && !template) return { ok: false, error: 'templateRequired' }
  return {
    ok: true,
    value: {
      auto_reply: body.auto_reply === true,
      template_name: template,
      template_language: template ? text(body.template_language) : null,
      reply_types: INDIAMART_TYPES.filter((type) => strings(body.reply_types).includes(type)),
      assign_user_ids: [...new Set(strings(body.assign_user_ids).filter((id) => UUID.test(id)))],
      pipeline_id: pipelineId,
      stage_id: stageId,
    },
  }
}
