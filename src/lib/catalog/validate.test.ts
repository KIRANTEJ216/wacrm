import { describe, expect, it } from 'vitest'
import { parseCategory, parseItem, parseSettings } from './validate'

const ACCOUNT = '11111111-2222-3333-4444-555555555555'
const OTHER = '99999999-2222-3333-4444-555555555555'
const settings = {
  enabled: true,
  welcome_message: 'Hi',
  services_label: 'Services',
  products_label: 'Products',
  enquiry_message: 'Soon',
  keywords: ['Hi', ' hi ', '', 5, 'Menu'],
}
const item = { category_id: OTHER, name: ' Haircut ', price_text: '', description: 'x' }
const photo = (account: string) => `/api/media/chat-media/account-${account}/1-a.png`

describe('catalog validation', () => {
  it('tidies keywords', () => {
    expect(parseSettings(settings)).toMatchObject({ ok: true, value: { keywords: ['hi', 'menu'] } })
  })

  it('only switches on for a real true', () => {
    expect(parseSettings({ ...settings, enabled: 'false' })).toMatchObject({
      value: { enabled: false },
    })
  })

  it('names the field that is missing or too long', () => {
    expect(parseSettings({ ...settings, services_label: 'x'.repeat(21) })).toEqual({
      ok: false,
      error: 'Services button can be at most 20 characters.',
    })
    expect(parseCategory({ name: ' ' })).toEqual({ ok: false, error: 'Name is required.' })
    expect(parseCategory(null).ok).toBe(false)
  })

  it('trims an item and stores blanks as null', () => {
    expect(parseItem(item, ACCOUNT)).toEqual({
      ok: true,
      value: {
        category_id: OTHER,
        name: 'Haircut',
        price_text: null,
        description: 'x',
        image_url: null,
        is_active: true,
      },
    })
  })

  it("accepts only the account's own uploaded photos", () => {
    expect(parseItem({ ...item, image_url: photo(ACCOUNT) }, ACCOUNT).ok).toBe(true)
    expect(parseItem({ ...item, image_url: photo(OTHER) }, ACCOUNT).ok).toBe(false)
    expect(parseItem({ ...item, image_url: 'https://example.com/a.png' }, ACCOUNT).ok).toBe(false)
  })
})
