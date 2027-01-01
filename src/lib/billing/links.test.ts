import { createHmac } from 'node:crypto'
import { expect, it } from 'vitest'
import { signatureMatches } from './razorpay'
import { upiLink } from './upi'

it('writes a UPI link every app can read', () => {
  const payment = { upi_id: 'shop@okaxis', payee_name: 'Asha & Sons', amount: 499.5, description: 'Invoice INV/26-27/0001' }
  expect(upiLink(payment)).toBe('upi://pay?pa=shop@okaxis&pn=Asha%20%26%20Sons&am=499.50&cu=INR&tn=Invoice%20INV%2026%2027%200001')
})

it('accepts only what Razorpay signed', () => {
  const body = '{"event":"payment_link.paid"}'
  const signature = createHmac('sha256', 'secret').update(body).digest('hex')
  expect(signatureMatches(body, signature, 'secret')).toBe(true)
  expect(signatureMatches(`${body} `, signature, 'secret')).toBe(false)
  expect(signatureMatches(body, signature, 'other')).toBe(false)
  expect(signatureMatches(body, null, 'secret')).toBe(false)
  expect(signatureMatches(body, 'é', 'secret')).toBe(false)
})
