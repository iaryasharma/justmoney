import { describe, it, expect } from 'vitest'
import { buildRequest, failureText, parseJsonReply, replyText, PROVIDERS, type Part } from './aiProvider'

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
      expect(b.messages[0].content).toBe('Coffee 120')
      expect(b.model).toBe(PROVIDERS[p].model)
    }
  })
  it('puts an image in the message and uses the vision model', () => {
    const r = buildRequest('groq', 'k', image)
    const b = r.body as { model: string; messages: { content: { type: string; image_url?: { url: string } }[] }[] }
    expect(b.model).toBe(PROVIDERS.groq.visionModel)
    expect(b.messages[0].content[1].image_url?.url).toBe('data:image/png;base64,AAAA')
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
    expect(() => parseJsonReply('no json here')).toThrow()
  })
  it('explains a failure in plain words', () => {
    expect(failureText('groq', 401)).toMatch(/key/)
    expect(failureText('openrouter', 429)).toMatch(/limit/)
    expect(failureText('gemini', 500)).toMatch(/500/)
  })
})
