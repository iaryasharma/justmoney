import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { write, KEYS } from '../core/storage'
import { extractInfo, extractInfoFromStatementText, sanitizeExtractedTransactions, testAI } from './ai'
import { cleanKey, failureText, keyOwner, parseJsonReply, PROVIDER_IDS, PROVIDERS, type AIProvider } from './aiProvider'
import { ask } from './ask'

const wrap = (p: AIProvider, answer: unknown) => (p === 'gemini' ? { candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] } : { choices: [{ message: { content: JSON.stringify(answer) } }] })
const reply = (body: unknown, status = 200) => vi.fn(async (_url: string, _init: RequestInit) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
const pick = (p: AIProvider) => { write(KEYS.aiProvider, p); write(KEYS.aiConsent, true); write(PROVIDERS[p].keyKey, 'test-key') }

describe('cloud AI, with the network replaced', () => {
  beforeEach(() => { write(KEYS.transactions, []); write(KEYS.aiModels, {}) })
  afterEach(() => { vi.unstubAllGlobals(); write(KEYS.aiConsent, false) })

  it.each(PROVIDER_IDS)('%s: reads a payment from the reply, with app, reference and date', async (p) => {
    pick(p)
    const f = reply(wrap(p, { paymentAmount: 120, paymentType: 'DEBIT', paymentReceiver: 'Blinkit', paymentCategory: 'Grocery', paymentSource: 'BANK', paymentApp: 'phonepe', reference: '634512987010', timestamp: '2026-11-05T10:15' }))
    vi.stubGlobal('fetch', f)
    expect(await extractInfo('blinkit 120')).toMatchObject({ paymentAmount: 120, paymentReceiver: 'Blinkit', paymentApp: 'PhonePe', ref: '634512987010', timestamp: new Date(2026, 10, 5, 10, 15).getTime() })
    expect(JSON.stringify(f.mock.calls[0][1].headers)).toContain('test-key')
  })

  it('sends nothing without consent', async () => {
    pick('groq'); write(KEYS.aiConsent, false)
    const f = reply({}); vi.stubGlobal('fetch', f)
    await expect(extractInfo('tea 20')).rejects.toThrow(/off/)
    expect(f).not.toHaveBeenCalled()
  })

  it('the Test button passes on a good answer and explains a bad one', async () => {
    vi.stubGlobal('fetch', reply(wrap('groq', { ok: true })))
    await expect(testAI('groq', 'k')).resolves.toBeUndefined()
    vi.stubGlobal('fetch', reply({ error: { message: 'API key not valid. Please pass a valid API key.' } }, 400))
    await expect(testAI('gemini', 'k')).rejects.toThrow(/did not accept the key/)
    vi.stubGlobal('fetch', reply({ error: { code: 'model_decommissioned' } }, 400))
    await expect(testAI('groq', 'k', 'old')).rejects.toThrow(/does not have that model/)
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(testAI('groq', 'k')).rejects.toThrow(/internet/)
    vi.stubGlobal('fetch', reply({}, 413))
    await expect(extractInfoFromStatementTextWithKey()).rejects.toThrow(/too much/)
  })
  const extractInfoFromStatementTextWithKey = () => { pick('groq'); return extractInfoFromStatementText('x') }

  it('tries again when the provider is busy, and gives up after three tries', async () => {
    vi.useFakeTimers()
    try {
      let n = 0
      const f = vi.fn(async () => (++n < 3 ? new Response('', { status: 503 }) : new Response(JSON.stringify(wrap('gemini', { ok: true })))))
      vi.stubGlobal('fetch', f)
      const good = testAI('gemini', 'k'); await vi.runAllTimersAsync(); await good
      expect(f).toHaveBeenCalledTimes(3)
      const busy = reply('', 503); vi.stubGlobal('fetch', busy)
      const bad = expect(testAI('gemini', 'k')).rejects.toThrow(/busy/); await vi.runAllTimersAsync(); await bad
      expect(busy).toHaveBeenCalledTimes(3)
    } finally { vi.useRealTimers() }
  })

  it('asks once more when the answer cannot be read', async () => {
    let n = 0
    const f = vi.fn(async () => new Response(JSON.stringify(n++ ? wrap('gemini', { ok: true }) : { candidates: [{ content: { parts: [{ text: '{"ok": tr' }] } }] })))
    vi.stubGlobal('fetch', f)
    await expect(testAI('gemini', 'k')).resolves.toBeUndefined()
    expect(f).toHaveBeenCalledTimes(2)
    vi.stubGlobal('fetch', reply({ candidates: [] }))
    await expect(testAI('gemini', 'k')).rejects.toThrow(/could not read/)
  })

  it('OpenRouter: a failure inside a 200 answer is told as it is, and a busy model is tried again', async () => {
    vi.stubGlobal('fetch', reply({ error: { code: 402, message: 'Insufficient credits' } }))
    await expect(testAI('openrouter', 'k')).rejects.toThrow(/no credit/)
    let n = 0
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(n++ ? wrap('openrouter', { ok: true }) : { choices: [{ finish_reason: 'error', error: { code: 502, message: 'Provider returned error' }, message: { content: '' } }] }))))
    await expect(testAI('openrouter', 'k')).resolves.toBeUndefined()
  })

  it('Groq: an answer that was not valid JSON is asked for once more', async () => {
    let n = 0
    const f = vi.fn(async () => (n++ ? new Response(JSON.stringify(wrap('groq', { ok: true }))) : new Response(JSON.stringify({ error: { message: 'Failed to generate JSON', code: 'json_validate_failed' } }), { status: 400 })))
    vi.stubGlobal('fetch', f)
    await expect(testAI('groq', 'k')).resolves.toBeUndefined()
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('Ask says why the AI did not answer', async () => {
    pick('gemini'); vi.stubGlobal('fetch', reply({}, 429))
    expect((await ask('give me a tip')).text).toMatch(/free limit/)
  })

  it('"can I afford" understands 1.5k and 2 lakh', async () => {
    write(KEYS.monthlyBudget, 100000)
    expect((await ask('can I afford 1.5k')).text).toContain('1,500')
    expect((await ask('can I afford ₹2 lakh')).text).toContain('1,00,000 short')
    write(KEYS.monthlyBudget, 0)
  })
})

it('takes a date in any form a model writes it, and drops an impossible one', () => {
  const at = (timestamp: unknown) => sanitizeExtractedTransactions([{ paymentAmount: 5, paymentType: 'DEBIT', paymentReceiver: 'X', timestamp }])[0]
  const ms = new Date(2026, 10, 5, 12).getTime()
  expect(at('2026-11-05')).toMatchObject({ timestamp: ms, timeUnknown: true })
  expect(at(ms).timestamp).toBe(ms)
  expect(at(ms / 1000).timestamp).toBe(ms)
  const d = new Date(), two = (n: number) => String(n).padStart(2, '0')
  expect(at(`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`).timestamp).toBeUndefined() // only "today": saved as now
  for (const bad of [null, '', 'yesterday', 12, '2099-01-01']) expect(at(bad).timestamp, String(bad)).toBeUndefined()
})

it('cleans a pasted key and knows whose it is', () => {
  expect(cleanKey(' "gsk_abc\u200B123"\n')).toBe('gsk_abc123')
  expect([keyOwner('gsk_1'), keyOwner('sk-or-v1-1'), keyOwner('AIza1'), keyOwner('AQ.x')]).toEqual(['groq', 'openrouter', 'gemini', null])
  expect(parseJsonReply('<think>maybe {"a":2}</think>{"a":1}')).toEqual({ a: 1 })
  expect(failureText('openrouter', 402)).toMatch(/credit/)
})
