// The cloud AI the user may switch on, with their own key: Google Gemini, Groq or OpenRouter. Each has a free tier. This file only builds
// the request and reads the reply for each, so it can be tested without a network; ai.ts decides what to ask.
import { KEYS } from '../core/storage'

export type AIProvider = 'gemini' | 'groq' | 'openrouter'
export type Part = { text: string } | { inline_data: { mime_type: string; data: string } }

export interface ProviderInfo {
  label: string
  /** Where the key is kept (never backed up). */
  keyKey: string
  keyHint: string
  getKeyUrl: string
  /** The model for text, and the one for a request with an image. Anything the user types in Settings replaces both. */
  model: string
  visionModel: string
}

// Model names change over time: that is why Settings lets the user type another one.
export const PROVIDERS: Record<AIProvider, ProviderInfo> = {
  gemini: { label: 'Google Gemini', keyKey: KEYS.geminiKey, keyHint: 'AIza…', getKeyUrl: 'https://aistudio.google.com/apikey', model: 'gemini-2.5-flash', visionModel: 'gemini-2.5-flash' },
  groq: { label: 'Groq', keyKey: KEYS.groqKey, keyHint: 'gsk_…', getKeyUrl: 'https://console.groq.com/keys', model: 'llama-3.3-70b-versatile', visionModel: 'meta-llama/llama-4-scout-17b-16e-instruct' },
  openrouter: { label: 'OpenRouter', keyKey: KEYS.openrouterKey, keyHint: 'sk-or-…', getKeyUrl: 'https://openrouter.ai/keys', model: 'openrouter/free', visionModel: 'openrouter/free' },
}
export const PROVIDER_IDS = Object.keys(PROVIDERS) as AIProvider[]

export interface AIRequest { url: string; headers: Record<string, string>; body: unknown }

const hasImage = (parts: Part[]) => parts.some((p) => 'inline_data' in p)

/** The request for one prompt (and any images) on the chosen provider. `model` is the user's own choice, if they set one. */
export function buildRequest(provider: AIProvider, key: string, parts: Part[], model?: string): AIRequest {
  const info = PROVIDERS[provider]
  const m = model?.trim() || (hasImage(parts) ? info.visionModel : info.model)
  if (provider === 'gemini') {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: { contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0.1 } },
    }
  }
  // Groq and OpenRouter speak the same chat format
  const content = hasImage(parts)
    ? parts.map((p) => ('text' in p ? { type: 'text', text: p.text } : { type: 'image_url', image_url: { url: `data:${p.inline_data.mime_type};base64,${p.inline_data.data}` } }))
    : parts.map((p) => ('text' in p ? p.text : '')).join('\n\n')
  return {
    url: provider === 'groq' ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: { model: m, messages: [{ role: 'user', content }], temperature: 0.1, response_format: { type: 'json_object' } },
  }
}

/** The text of the model's answer, whichever provider sent it. */
export function replyText(provider: AIProvider, body: unknown): string {
  const b = body as { candidates?: { content?: { parts?: { text?: string }[] } }[]; choices?: { message?: { content?: unknown } }[] }
  if (provider === 'gemini') return b?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
  const c = b?.choices?.[0]?.message?.content
  if (typeof c === 'string') return c
  return Array.isArray(c) ? c.map((p: { text?: string }) => p?.text ?? '').join('') : ''
}

/** JSON from a reply. Models without a strict JSON mode wrap it in a code fence or add a sentence around it, so those are peeled off. */
export function parseJsonReply<T>(text: string): T {
  const t = text.trim()
  try { return JSON.parse(t) as T } catch { /* peel it */ }
  const unfenced = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try { return JSON.parse(unfenced) as T } catch { /* look for the braces */ }
  const a = unfenced.indexOf('{'), b = unfenced.lastIndexOf('}')
  if (a >= 0 && b > a) return JSON.parse(unfenced.slice(a, b + 1)) as T
  throw new Error('The AI did not return JSON')
}

/** A short, plain reason for a failed request. */
export function failureText(provider: AIProvider, status: number) {
  const name = PROVIDERS[provider].label
  if (status === 401 || status === 403) return `${name} did not accept the key. Check it in Settings.`
  if (status === 429) return `${name}'s free limit is reached for now. Try again in a minute, or pick another provider in Settings.`
  if (status === 404) return `${name} does not have that model. Check the model name in Settings.`
  return `${name} request failed (${status})`
}
