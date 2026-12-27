import { expect, it } from 'vitest'
import { parseSourceSettings } from './validate'

const id = '11111111-1111-4111-8111-111111111111'

it('keeps known values and drops the rest', () => {
  expect(
    parseSourceSettings({
      auto_reply: true, template_name: ' hello ', template_language: 'en', reply_types: ['W', 'X', 3],
      assign_user_ids: [id, id, 'nobody'], pipeline_id: id, stage_id: id, token: 'mine',
    }),
  ).toEqual({
    ok: true,
    value: {
      auto_reply: true, template_name: 'hello', template_language: 'en', reply_types: ['W'],
      assign_user_ids: [id], pipeline_id: id, stage_id: id,
    },
  })
})

it('needs a template to greet, and a stage with its pipeline', () => {
  expect(parseSourceSettings(null)).toEqual({ ok: false, error: 'settingsInvalid' })
  expect(parseSourceSettings({ auto_reply: true })).toEqual({ ok: false, error: 'templateRequired' })
  expect(parseSourceSettings({ pipeline_id: id })).toEqual({ ok: false, error: 'stageRequired' })
  expect(parseSourceSettings({ pipeline_id: 'a', stage_id: 'b' })).toEqual({ ok: false, error: 'settingsInvalid' })
})
