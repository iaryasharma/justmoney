import { describe, it, expect } from 'vitest'
import { buildRequest, currentModels, failureText, maskPrivate, SYSTEM_PROMPT, parseJsonReply, replyText, PROVIDERS, PROVIDER_IDS, type Part } from './aiProvider'

const text: Part[] = [{ text: 'Coffee 120' }]
const image: Part[] = [{ text: 'Read this' }, { inline_data: { mime_type: 'image/png', data: 'AAAA' } }]

describe('cloud AI providers', () => {
  it('sends Gemini the key in a header, never in the address', () => {
    const r = buildRequest('gemini', 'k1', text)
    expect(r.url).toContain('generativelanguage.googleapis.com')
    expect(r.url).not.toContain('k1')
    expect(r.headers['x-goog-api-key']).toBe('k1')
  })
  it('sends Groq and OpenRouter as chat requests with a bearer key, asking for JSON', () => {
    for (const p of ['groq', 'openrouter'] as const) {
      const r = buildRequest(p, 'k2', text)
      expect(r.headers.Authorization).toBe('Bearer k2')
      expect(r.url).not.toContain('k2')
      const b = r.body as { model: string; messages: { content: unknown }[]; response_format: { type: string } }
      expect(b.response_format.type).toBe('json_object')
      expect(b.messages[0].content).toBe(SYSTEM_PROMPT)
      expect(b.messages[1].content).toBe('Coffee 120')
      expect(b.model).toBe(PROVIDERS[p].model)
    }
  })
  it('puts an image in the message and uses the vision model', () => {
    const r = buildRequest('groq', 'k', image)
    const b = r.body as { model: string; messages: { content: { type: string; image_url?: { url: string } }[] }[] }
    expect(b.model).toBe(PROVIDERS.groq.visionModel)
    expect(b.messages[1].content[1].image_url?.url).toBe('data:image/png;base64,AAAA')
  })
  it('uses a model the user typed, for text and images alike', () => {
    expect((buildRequest('groq', 'k', text, ' my-model ').body as { model: string }).model).toBe('my-model')
    expect((buildRequest('openrouter', 'k', image, 'x/y:free').body as { model: string }).model).toBe('x/y:free')
    expect(buildRequest('gemini', 'k', text, 'gemini-x').url).toContain('/models/gemini-x:')
  })
  it('reads the answer of each provider', () => {
    expect(replyText('gemini', { candidates: [{ content: { parts: [{ text: '{"a":' }, { text: '1}' }] } }] })).toBe('{"a":1}')
    expect(replyText('groq', { choices: [{ message: { content: '{"a":1}' } }] })).toBe('{"a":1}')
    expect(replyText('openrouter', { choices: [{ message: { content: [{ text: '{"a":' }, { text: '1}' }] } }] })).toBe('{"a":1}')
    expect(replyText('groq', {})).toBe('')
  })
  it('finds the JSON in a fenced or wrapped reply', () => {
    expect(parseJsonReply<{ a: number }>('{"a":1}')).toEqual({ a: 1 })
    expect(parseJsonReply<{ a: number }>('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(parseJsonReply<{ a: number }>('Here you go: {"a":1} Hope that helps')).toEqual({ a: 1 })
    expect(parseJsonReply('{"a":[1,2,],\n}')).toEqual({ a: [1, 2] })
    expect(() => parseJsonReply('no json here')).toThrow(/could not read/)
    expect(() => parseJsonReply('{"a": oops}')).toThrow(/could not read/)
  })
  it('Groq pictures go to a model that can see, whatever was picked for text', () => {
    const model = (m: string) => (buildRequest('groq', 'k', image, m).body as { model: string }).model
    expect(model('openai/gpt-oss-20b')).toBe(PROVIDERS.groq.visionModel)
    expect(buildRequest('groq', 'k', image).body).toMatchObject({ reasoning_format: 'hidden' })
    expect(buildRequest('groq', 'k', [{ text: 'x' }]).body).not.toHaveProperty('reasoning_format')
    expect(model('qwen/qwen3.8-27b')).toBe('qwen/qwen3.8-27b')
  })
  it('offers the newest of each Gemini family, without speech, image or retired models', () => {
    const g = (name: string, methods = ['generateContent']) => ({ name: `models/${name}`, displayName: name, supportedGenerationMethods: methods })
    const ids = currentModels('gemini', { models: [
      'gemini-2.5-flash-preview-tts', 'gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3-flash-preview', 'gemini-3.1-pro-preview', 'gemini-3.1-pro-preview-customtools', 'gemini-3.1-flash-lite-preview',
      'gemini-3.1-flash-lite', 'gemini-3.1-flash-image', 'gemini-3.5-flash-lite', 'gemini-3.7-flash', 'gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon', 'gemini-helium', 'gemini-4-helium', 'gemini-flash-lite-latest', 'gemma-4-31b-it', 'lyria-4',
    ].map((n) => g(n)).concat(g('gemini-9-live', ['bidiGenerateContent'])) }).map((m) => m.id)
    expect(ids).toEqual(['gemini-flash-lite-latest', 'gemini-helium', 'gemini-4-carbon', 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-pro-preview', 'gemma-4-31b-it'])
  })
  it('lists Groq chat models that are switched on, newest first', () => {
    const ids = currentModels('groq', { data: [{ id: 'openai/gpt-oss-120b', created: 1, active: true }, { id: 'qwen/qwen3.8-27b', created: 3, active: true }, { id: 'whisper-large-v3', created: 9 }, { id: 'old', created: 8, active: false }, { id: 'llama-3.3-70b-versatile', created: 2 }] }).map((m) => m.id)
    expect(ids).toEqual(['qwen/qwen3.8-27b', 'openai/gpt-oss-120b'])
  })
  it('lists OpenRouter models that read pictures and are not leaving, free ones first', () => {
    const now = Date.UTC(2026, 11, 23), s = now / 1000
    const m = (id: string, created: number, more = {}) => ({ id, created, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, supported_parameters: ['response_format'], ...more })
    const ids = currentModels('openrouter', { data: [m('a/paid', s - 10), m('a/new:free', s - 20), m('a/old', s - 500 * 86400), m('openrouter/free', s - 500 * 86400), m('a/ending', s, { expiration_date: '2027-01-07' }), m('a/new:batch', s), m('a/text', s, { architecture: { input_modalities: ['text'], output_modalities: ['text'] } })] }, now).map((x) => x.id)
    expect(ids).toEqual(['a/new:free', 'openrouter/free', 'a/paid'])
  })
  it('an empty or odd list gives no models', () => { for (const p of PROVIDER_IDS) expect(currentModels(p, {})).toEqual([]) })
  it('masks private numbers and addresses in what is sent, and keeps what a payment needs', () => {
    const out = maskPrivate('Mail a.b@example.com, UPI 9000000001@ybl and examplestore@okaxis, call +91 90000 00001 or 9000000002, PAN ABCDE1234F, card 4000 0000 0000 0002, Aadhaar 2000 3000 4000, a/c 50100000000001')
    expect(out).toBe('Mail [email], UPI [upi id] and examplestore, call [phone] or [phone], PAN [pan], card [card], Aadhaar [id], a/c [number]')
    const keep = 'Paid Rs 1,23,456.00 to Shop on 2026-12-05T10:15, 05/12/2026, A/c XX1234, Ref 612345678901, [{"amount":1500},{"amount":27500.5}]'
    expect(maskPrivate(keep)).toBe(keep)
    const g = JSON.stringify(buildRequest('gemini', 'k', [{ text: 'a/c 50100000000001' }]).body)
    expect(g).toContain('systemInstruction'); expect(g).not.toContain('50100000000001')
  })
  it('explains a failure in plain words', () => {
    expect(failureText('groq', 401)).toMatch(/key/)
    expect(failureText('openrouter', 404, 'No endpoints found matching your data policy')).toMatch(/privacy settings/)
    expect(failureText('openrouter', 404, 'No endpoints found that support image input')).toMatch(/cannot read pictures/)
    expect(failureText('openrouter', 502)).toMatch(/busy/)
    expect(failureText('openrouter', 429)).toMatch(/limit/)
    expect(failureText('gemini', 500)).toMatch(/500/)
    expect(failureText('gemini', 429, 'free_tier_requests, limit: 0, model: x')).toMatch(/not in the free tier/)
    expect(failureText('gemini', 503)).toMatch(/busy/)
  })
})
