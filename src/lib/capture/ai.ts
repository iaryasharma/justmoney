// Replaces AboutMoney's private backend (extract-info, extract-info-from-image,
// extract-info-from-doc, spending-insights) with direct calls to the cloud AI the user chose (Gemini, Groq or
// OpenRouter) using their own API key, plus on-device fallbacks.
import { read, KEYS } from '../core/storage'
import { buildVendorCategoryMap, getCategories, normalizeSource } from '../core/data'
import { parseStatementText } from './statement'
import { UPI_APPS } from '../accounts/accounts'
import { FAMILY, getFamily, guessIncomeCategory, INCOME_CATEGORIES, matchFamily } from '../core/money'
import { getCurrency } from '../core/format'
import { understand } from './nlparse'
import { BadReplyError, buildRequest, currentModels, errorInside, failureText, modelsRequest, parseJsonReply, PROVIDERS, replyText, type AIProvider, type AIRequest, type Part } from './aiProvider'
import type { Insight, NewTransaction, PaymentType, Transaction } from '../core/types'

export class NoTransactionInfoError extends Error { code = 'NO_TRANSACTION_INFO' }
export class AIUnavailableError extends Error {}

export const hasAIConsent = () => read<boolean>(KEYS.aiConsent, false) === true
export const getAIProvider = (): AIProvider => { const p = read<string>(KEYS.aiProvider, 'gemini'); return p in PROVIDERS ? (p as AIProvider) : 'gemini' }
export const aiProviderLabel = () => PROVIDERS[getAIProvider()].label
export const getApiKey = () => read<string>(PROVIDERS[getAIProvider()].keyKey, '').trim()
export const aiReady = () => hasAIConsent() && !!getApiKey()

export async function callAI<T>(parts: Part[], timeoutMs = 60000): Promise<T> {
  if (!hasAIConsent()) throw new AIUnavailableError('AI processing is off. Enable it from Settings.')
  const key = getApiKey()
  if (!key) throw new AIUnavailableError(`Add a ${aiProviderLabel()} API key in Settings to use AI.`)
  const provider = getAIProvider()
  return send<T>(provider, key, parts, read<Record<string, string>>(KEYS.aiModels, {})[provider], timeoutMs)
}

/** Settings → AI → Test: asks for one fixed word, so a wrong key or a retired model shows up at once. None of the user's data is sent. */
export async function testAI(provider: AIProvider, key: string, model?: string) {
  const r = await send<{ ok?: unknown }>(provider, key, [{ text: 'Respond with JSON {"ok": true} and nothing else.' }], model, 30000)
  if (r?.ok !== true) throw new Error(`${PROVIDERS[provider].label} answered, but not in the form the app needs. Try another model.`)
}

/** The current models this key can ask for, from the provider's own list. */
export const listModels = async (provider: AIProvider, key: string) => currentModels(provider, await request(provider, modelsRequest(provider, key), 20000))

async function send<T>(provider: AIProvider, key: string, parts: Part[], model: string | undefined, timeoutMs: number): Promise<T> {
  const once = async () => parseJsonReply<T>(replyText(provider, await request(provider, buildRequest(provider, key, parts, model), timeoutMs)))
  // an unreadable answer is rare and random: asking once more nearly always works
  return once().catch((e) => { if (e instanceof BadReplyError) return once(); throw e })
}

/** One call to a provider; a failure comes back as a plain sentence. */
async function request(provider: AIProvider, req: Omit<AIRequest, 'body'> & { body?: unknown }, timeoutMs: number): Promise<unknown> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const call = () => fetch(req.url, { method: req.body ? 'POST' : 'GET', headers: req.headers, body: req.body ? JSON.stringify(req.body) : undefined, signal: ctrl.signal }).catch(() => {
      throw new Error(ctrl.signal.aborted ? `${PROVIDERS[provider].label} took too long to answer. Try again.` : `Could not reach ${PROVIDERS[provider].label}. Check your internet connection.`)
    })
    // "too busy" usually passes in a moment: two more tries before giving up
    for (const wait of [1200, 3000, 0]) {
      const res = await call()
      const text = await res.text().catch(() => '')
      let body: unknown = null
      try { body = JSON.parse(text) } catch { /* an error page, or a cut-off answer */ }
      const failed = res.ok ? errorInside(body) : { status: res.status, detail: text }
      if (!failed && body !== null) return body
      if (!failed || /json_validate_failed|failed to generate json/i.test(failed.detail)) throw new BadReplyError(`${PROVIDERS[provider].label} sent an answer the app could not read. Try again.`)
      if (!wait || ![502, 503, 529].includes(failed.status)) throw new Error(failureText(provider, failed.status, failed.detail))
      await new Promise((r) => setTimeout(r, wait))
    }
    throw new BadReplyError('No answer') // not reached: the last try returns or throws
  } finally {
    clearTimeout(timer)
  }
}

function context() {
  const now = new Date()
  return [
    `Today is ${now.toDateString()} (local time).`,
    `User currency: ${getCurrency()}.`,
    `Expense categories (for DEBIT): ${JSON.stringify(getCategories())}. Pick the closest one; use "Others" if nothing fits. Money sent to a family member is "Family".`,
    `Income categories (for CREDIT, i.e. money received): ${JSON.stringify(INCOME_CATEGORIES)}. e.g. money from parents/siblings → "Family", IPO/share/trading profit → "Stocks & IPO".`,
    `The user's family members: ${JSON.stringify(getFamily().map((m) => ({ name: m.name, relation: m.relation })))}. For money from/to family, paymentReceiver is the person's name or relation (e.g. "Dad").`,
    `The user's past category choices per receiver (prefer these): ${JSON.stringify(buildVendorCategoryMap())}.`,
    'paymentType is "DEBIT" for money going out and "CREDIT" for money coming in (salary, refunds, cashback, received).',
    'paymentSource is one of "BANK" (UPI/netbanking), "CASH", "CREDIT_CARD", "DEBIT_CARD", or null if unknown.',
    'timestamp is local date and time as "YYYY-MM-DDTHH:mm" (or "YYYY-MM-DD" when no time is stated); use null if no date is stated.',
    `paymentApp is the app the payment was made with, one of ${JSON.stringify(UPI_APPS)}, or null. It is never the payee.`,
    'reference is the UPI / UTR reference number (digits only), or null.',
    'paymentReceiver is a short, Title Case merchant/payee/payer name.',
  ].join('\n')
}

const TXN_SHAPE = '{"paymentAmount": number, "paymentType": "DEBIT"|"CREDIT", "paymentReceiver": string, "paymentCategory": string, "paymentSource": string|null, "paymentApp": string|null, "reference": string|null, "timestamp": string|null}'

interface RawTxn {
  paymentAmount?: unknown; paymentType?: unknown; paymentReceiver?: unknown
  paymentCategory?: unknown; paymentSource?: unknown; timestamp?: unknown; paymentApp?: unknown; reference?: unknown
}

/** A model's date, however it wrote it: "2026-12-23T10:15", "2026-12-23", epoch seconds or milliseconds. A day in the future or before 2000 is a misreading. */
function whenOf(v: unknown): { timestamp?: number; timeUnknown?: true } {
  const s = String(v ?? '').trim()
  const n = Number(s)
  const day = /^\d{4}-\d{2}-\d{2}$/.test(s)
  const ts = !s ? NaN : Number.isFinite(n) ? (n < 1e11 ? n * 1000 : n) : new Date(day ? `${s}T12:00` : s).getTime()
  if (!(ts > Date.UTC(2000, 0, 1)) || ts > Date.now() + 86400000) return {}
  if (day && new Date(ts).toDateString() === new Date().toDateString()) return {} // just "today": saved as now
  return { timestamp: ts, ...(day ? { timeUnknown: true as const } : {}) }
}

export function sanitizeExtractedTransactions(rows: RawTxn[] | undefined): NewTransaction[] {
  const cats = getCategories()
  return (rows ?? []).flatMap((r): NewTransaction[] => {
    const amount = Number(String(r.paymentAmount ?? '').replace(/[^0-9.]/g, ''))
    const type = r.paymentType === 'DEBIT' || r.paymentType === 'CREDIT' ? (r.paymentType as PaymentType) : null
    const receiver = String(r.paymentReceiver ?? '').trim()
    if (!(amount > 0) || !type || !receiver) return []
    const cat = String(r.paymentCategory ?? '')
    const app = UPI_APPS.find((a) => a.toLowerCase() === String(r.paymentApp ?? '').trim().toLowerCase())
    const ref = String(r.reference ?? '').replace(/\s/g, '')
    const extra = { ...whenOf(r.timestamp), ...(app && app !== 'Other' ? { paymentApp: app } : {}), ...(/^\d{9,16}$/.test(ref) ? { ref } : {}) }
    if (type === 'CREDIT') {
      return [{
        paymentAmount: amount, paymentType: type, paymentReceiver: receiver,
        paymentCategory: INCOME_CATEGORIES.includes(cat) ? cat : guessIncomeCategory(receiver),
        paymentSource: normalizeSource(r.paymentSource), ...extra,
      }]
    }
    return [{
      paymentAmount: amount, paymentType: type, paymentReceiver: receiver,
      paymentCategory: cats.includes(cat) ? cat : 'Others',
      paymentSource: normalizeSource(r.paymentSource),
      ...extra,
    }]
  })
}

/** A free-text answer from the cloud AI (used by "Ask your money"). */
export async function askAI(prompt: string): Promise<string> {
  const r = await callAI<{ answer?: string }>([{ text: `${prompt}

Respond with JSON {"answer": "<your answer>"}.` }], 45000)
  return (r.answer ?? '').trim()
}

/** Free text or voice transcript → one transaction. */
export async function extractInfo(text: string): Promise<NewTransaction> {
  const r = await callAI<RawTxn>([{
    text: `${context()}\n\nExtract a single transaction from the user's message. Respond with JSON ${TXN_SHAPE}. If the message contains no amount, respond with {"paymentAmount": null, "paymentType": null}.\n\nMessage: ${JSON.stringify(text)}`,
  }], 30000)
  if (r.paymentAmount == null || r.paymentType == null) throw new NoTransactionInfoError('No transaction info found')
  const [t] = sanitizeExtractedTransactions([r])
  if (!t) throw new NoTransactionInfoError('No transaction info found')
  return t
}

/** Receipt, invoice or payment-app screenshot → transactions. */
export async function extractInfoFromImage(file: File): Promise<NewTransaction[]> {
  const data = await fileToBase64(file)
  const r = await callAI<{ transactions?: RawTxn[] }>([
    { text: `${context()}\n\nThis image is a receipt, bill, or payment-app/bank screenshot. Extract every completed transaction visible. For a receipt, return one transaction for the total. Respond with JSON {"transactions": [${TXN_SHAPE}]}.` },
    { inline_data: { mime_type: file.type || 'image/jpeg', data } },
  ], 60000)
  return sanitizeExtractedTransactions(r.transactions)
}

/** Text extracted from a bank/card statement → transactions. */
export async function extractInfoFromStatementText(text: string): Promise<NewTransaction[]> {
  const r = await callAI<{ transactions?: RawTxn[] }>([{
    text: `${context()}\n\nBelow is the text of a bank, card, or wallet statement. Extract every transaction row (skip opening/closing balances and totals). Use each row's date for timestamp (noon local time if no time). Amounts in a Deposit/Credit column are CREDIT (money received) and in a Withdrawal/Debit column are DEBIT. If unsure, use the running Balance column: balance going up means CREDIT, going down means DEBIT. Respond with JSON {"transactions": [${TXN_SHAPE}]}.\n\n--- STATEMENT ---\n${text.slice(0, 200000)}`,
  }], 90000)
  return sanitizeExtractedTransactions(r.transactions)
}

/** The month explained: the budget, what is changing, where it is heading and what to do. `data` holds figures the app has already worked out. */
export async function analyseMonth(data: object): Promise<Insight[]> {
  const part = '[{"suggestion": "short headline", "tip": "one or two sentences"}]'
  const r = await callAI<Record<string, Insight[] | undefined>>([{
    text: `Explain this person's month to them like a practical money coach in India. Currency: ${getCurrency()}; write amounts like ₹1,23,456.
DATA (figures the app has worked out; spending excludes family support, monthly commitments, loans and transfers): ${JSON.stringify(data)}

Respond with JSON {"budget": ${part}, "trends": ${part}, "forecast": ${part}, "actions": ${part}}.
- budget (1-2): how the month stands against the plan's limit and saving target, and which categories drive it. If there is no limit, compare with the usual month.
- trends (2-3): what is really rising or falling against the usual month, with both amounts; repeated places; weekends. Early in a month, do not call a category down just because the month is not over. Empty list if usualMonth is null.
- forecast (1-2): the likely month end and next month, and what would change them. Use likelyByMonthEnd and likelyNextMonth as they are; say "about" or "likely", never as certain. If monthIsOver, only next month.
- actions (2-4): concrete steps for the days left and for next month, biggest saving first (money already spent cannot be saved any more), each with the rupees it would save in a month and a suggested limit where it helps. Never suggest cutting medicine, rent, fees or family support.
Every amount must come from DATA or be simple arithmetic on it.`,
  }], 60000)
  const kinds = { budget: 'budget', trends: 'trend', forecast: 'forecast', actions: 'action' } as const
  const out = (Object.keys(kinds) as (keyof typeof kinds)[]).flatMap((k) => (Array.isArray(r[k]) ? r[k] : []).filter((s) => s?.suggestion && s?.tip).map((s) => ({ suggestion: String(s.suggestion), tip: String(s.tip), kind: kinds[k] })))
  if (!out.length) throw new Error(`${aiProviderLabel()} did not send an analysis. Try again.`)
  return out
}

/** Personal suggestions about the plan, from numbers only (no names): what to do next with the money. */
export async function generateAdvice(summary: string, area: string): Promise<Insight[]> {
  const r = await callAI<{ suggestions?: Insight[] }>([{
    text: `You are a warm, practical personal-finance coach for someone in India. Currency: ${getCurrency()}. Focus: ${area}.
Here are their numbers (no names):
${summary}

Give 3-4 specific, actionable suggestions that help them save more and spend carefully, using these numbers. Be concrete (say amounts and days), kind, and never shaming. Respond with JSON {"suggestions": [{"suggestion": "short headline", "tip": "one or two sentences"}]}.`,
  }], 60000)
  return (r.suggestions ?? []).filter((s) => s?.suggestion && s?.tip).slice(0, 4)
}

const FALLBACK_INSIGHTS: Insight[] = [
  { suggestion: 'Track your spending', tip: 'Regular expense tracking helps you identify where your money goes and find savings opportunities.' },
  { suggestion: 'Emergency fund', tip: 'Aim to save 3-6 months of expenses as an emergency fund for financial security.' },
  { suggestion: 'Health budget', tip: 'Set aside a monthly budget for health checkups and wellness to avoid large unexpected medical expenses.' },
]

export function ensureMinSuggestions(list: Insight[], min = 3) {
  const out = [...list]
  for (const f of FALLBACK_INSIGHTS) {
    if (out.length >= min) break
    if (!out.some((s) => s.suggestion === f.suggestion)) out.push(f)
  }
  return out
}

/** On-device insights used when AI is off: simple, number-grounded observations. */
export function localInsights(txns: Transaction[], prev: Transaction[], salary: number, fmt: (n: number) => string): Insight[] {
  const debits = txns.filter((t) => t.paymentType === 'DEBIT')
  const total = debits.reduce((a, t) => a + t.paymentAmount, 0)
  const out: Insight[] = []
  if (!debits.length) return out
  const byCat = new Map<string, number>()
  debits.forEach((t) => byCat.set(t.paymentCategory, (byCat.get(t.paymentCategory) ?? 0) + t.paymentAmount))
  const [topCat, topAmt] = [...byCat.entries()].sort((a, b) => b[1] - a[1])[0]
  out.push({ suggestion: `${topCat} is your biggest spend`, tip: `${fmt(topAmt)} went to ${topCat} — ${Math.round((topAmt / total) * 100)}% of this month's spending. Trimming it by 10% saves ${fmt(topAmt * 0.1)}.` })
  const byRecv = new Map<string, { n: number; amt: number }>()
  debits.forEach((t) => {
    const v = byRecv.get(t.paymentReceiver) ?? { n: 0, amt: 0 }
    byRecv.set(t.paymentReceiver, { n: v.n + 1, amt: v.amt + t.paymentAmount })
  })
  const [frequent, f] = [...byRecv.entries()].sort((a, b) => b[1].n - a[1].n)[0]
  if (f.n >= 3) out.push({ suggestion: `Frequent spends at ${frequent}`, tip: `${f.n} payments to ${frequent} adding up to ${fmt(f.amt)}. Small repeat purchases add up fast.` })
  const prevTotal = prev.filter((t) => t.paymentType === 'DEBIT').reduce((a, t) => a + t.paymentAmount, 0)
  if (prevTotal > 0) {
    const pct = Math.round(((total - prevTotal) / prevTotal) * 100)
    out.push(pct > 0
      ? { suggestion: pct > 1000 ? `Spending is up ${fmt(total - prevTotal)}` : `Spending is up ${pct}%`, tip:`You've spent ${fmt(total - prevTotal)} more than last month so far. Review recent non-essentials.` }
      : { suggestion: `Spending is down ${Math.abs(pct)}%`, tip: `Nice — ${fmt(prevTotal - total)} less than last month. Consider moving the difference to savings.` })
  }
  if (salary > 0) {
    const rate = Math.round(((salary - total) / salary) * 100)
    out.push({ suggestion: rate >= 20 ? `You're saving ~${rate}% of income` : `Savings rate is ${rate}%`, tip: rate >= 20 ? 'Keep it up — automate a SIP or RD so the savings happen first.' : 'Aim for at least 20%. Set a monthly budget on Home to keep spending in check.' })
  }
  const weekend = debits.filter((t) => [0, 6].includes(new Date(t.timestamp).getDay())).reduce((a, t) => a + t.paymentAmount, 0)
  if (weekend / total > 0.4) out.push({ suggestion: 'Weekends cost you the most', tip: `${Math.round((weekend / total) * 100)}% of spending happens on weekends. Plan weekend outings ahead with a cap.` })
  return out
}

/**
 * Offline parser for what someone types or says, in any order: "₹500 to Swiggy", "paid two hundred fifty for tea cash", "gym 1500 phonepe".
 * The amount, where it was paid from, the merchant and the category are worked out by nlparse.ts from the user's own accounts and history.
 */
export function localParseTransaction(text: string): NewTransaction | null {
  const u = understand(text, guessCategory)
  if (!u || !(u.amount > 0)) return null
  const amount = u.amount
  // Money in: "received", "got", "papa sent 5000", "IPO profit 12000", "dividend 800"…
  const familyWho = matchFamily(text)?.name ?? text.match(FAMILY_WHO)?.[1]
  const credit = /\b(received|credit(?!\s*card)|credited|salary|refund|income|cashback|got|gave me|sent me|profit|dividend|interest|bonus|stipend|won|earned|reimbursed|reimbursement)\b/i.test(text)
    || (!!familyWho && new RegExp(String.raw`\b${familyWho}\s+(sent|gave|transferred|paid)\b`, 'i').test(text))
  // "tea 20": tea is what was paid for, not who was paid. With no real merchant, the words become the note (unless the user turned that off).
  const asNote = !credit && !familyWho && u.merchantFrom === 'leftover' && read<boolean>(KEYS.descriptionAsNote, true)
  let receiver = (credit && familyWho) || (asNote ? 'Expense' : u.merchant) || 'Expense'
  const from = {
    ...(u.source?.paymentMethodId ? { paymentMethodId: u.source.paymentMethodId } : {}),
    ...(u.source?.paymentSource ? { paymentSource: u.source.paymentSource } : {}),
    ...(u.source?.app ? { paymentApp: u.source.app } : {}),
  }
  if (credit) {
    const category = guessIncomeCategory(text)
    // "IPO profit 12000" has no payer: name it after the source instead of a stray word
    if (!familyWho && !/\bfrom\b/i.test(text) && !u.merchantKnown) receiver = category === 'Other income' ? 'Money received' : category
    return { paymentAmount: amount, paymentType: 'CREDIT', paymentReceiver: receiver, paymentCategory: category, ...from }
  }
  return { paymentAmount: amount, paymentType: 'DEBIT', paymentReceiver: receiver, paymentCategory: familyWho ? FAMILY : u.category, ...(asNote && u.merchant ? { note: u.merchant } : {}), ...from }
}

const FAMILY_WHO = /\b(mom|mum|mummy|mother|maa|amma|dad|daddy|papa|father|appa|brother|bhai|bhaiya|sister|didi|wife|husband|uncle|aunty|aunt|chacha|mama|nana|nani|dada|dadi|grandpa|grandma|parents)\b/i


const KEYWORDS: [string, RegExp][] = [
  ['Entertainment', /netflix|prime\s?video|amazon\s?prime|\bprime\b|hotstar|crunchy\s?roll|you\s?tube|apple\s?music|bookmyshow|book\s?my\s?show|\bpvr\b|\binox\b|cinepolis|cinema|movie|theatre|theater|concert|\bshow\s?tickets?\b|comedy\s?show|district\.in|insider\.in|amusement|wonderla|imagica|bowling|arcade/i],
  ['Education', /\bschool\b|tuition|coaching|\bcollege\b|universit|\bexam\s?fees?\b|\bcourse\b|udemy|coursera|byju|unacademy|vedantu|textbook|notebooks?\b|stationery|\bfees\b/i],
  ['Fitness', /\bgym\b|gyms?\b|fitness|workout|crossfit|zumba|pilates|\byoga\b|prot(?:ei|ie)n|\bwhey\b|creatine|bcaa|pre-?workout|mass\s?gainer|muscleblaze|myprotein|healthkart|optimum\s?nutrition|cult\.?\s?fit|anytime\s?fitness|gold'?s\s?gym|dumbbell|treadmill|supplements?\b/i],
  ['Snacks', /snack|chips|namkeen|biscuit|cookie|samosa|vada\s?pav|pani\s?puri|golgappa|bhel|maggi|haldiram|bikaner|lays|kurkure|bingo|ice\s?cream|chocolate|cadbury|candy|popcorn|chaat|bakery|\bchai\b|\btea\b|tea\s?stall|juice|kulfi|waffle|wafer/i],
  ['Food', /\btoing\b|chaayos|cafe\s?coffee\s?day|\bccd\b|wendy|bikaner\s?wala|burger\s?singh|burger\s?king|swiggy|zomato|savana|brown\s?sugar|dosaka|restaurant|cafe|coffee|starbucks|pizza|burger|lunch|dinner|breakfast|food|domino|kfc|mcdonald/i],
  ['Grocery', /grocery|blinkit|zepto|bigbasket|instamart|amazon\s?(?:now|fresh)|flipkart\s?minutes|d-?\s?mart|vegetable|milk|supermarket|general store|kirana|provision|reliance fresh|more retail|big bazaar|smart\s?baza{1,2}r|spencer/i],
  ['Fuel', /petrol|diesel|\bfuel\b|\bcng\b|indian\s?oil|\biocl\b|\bhpcl?\b|bharat\s?petroleum|\bbpcl\b|reliance\s?bp|jio-?bp|nayara|\bshell\b|petrol\s?pump/i],
  ['Games', /steam|roblox|playstation|\bpsn\b|xbox|nintendo|epic\s?games|riot|valorant|bgmi|krafton|free\s?fire|garena|dream11|\bmpl\b|gaming|\bgames?\b|pubg|supercell|clash|codm/i],
  ['Travel', /uber|\bola\b|ola\s?cabs|rapido|abhi\s?bus|red\s?bus|\bauto(?!\s?(debit|pay))\b|rickshaw|metro|namma\s?yatri|bmrc|dmrc|jmrc|pmrda|irctc|train|flight|indigo|petrol|fuel|\bcabs?\b|taxi|\bbus(?:es)?\b|travel/i],
  ['Shopping', /amazon|flipkart|myntra|ajio|meesho|westside|zudio|(?:reliance\s*)?trends|red\s?tape|limeroad|lime\s?road|max\s?(?:fashion|shopping)|vishal\s?mega\s?mart|\bv\s?-?\s?mart\b|bonkers\s?corner|glitchez|\bzara\b|h\s?&\s?m\b|levi'?s|decathlon|shopping|clothes|shoes/i],
  ['Rent', /\brent(?:al)?\b|landlord|pg\b/i],
  ['Health', /pharmacy|medicine|doctor|hospital|apollo|1mg|pharmeasy|health/i],
  ['Subscriptions', /spotify|subscription|icloud|google one/i],
  ['EMI/Bill', /\bemi\b|bill|electricity|recharge|broadband|wifi|airtel|\bbsnl\b|jio|insurance/i],
  ['Investments', /sip|mutual fund|zerodha|groww|stocks|investment|ppf|fd\b/i],
]
export function guessCategory(text: string) {
  const cats = getCategories()
  return KEYWORDS.find(([c, re]) => cats.includes(c) && re.test(text))?.[0] ?? 'Others'
}


/** Best-effort statement-row parser for when AI is unavailable (see statement.ts). */
export function localParseStatement(text: string): NewTransaction[] {
  return parseStatementText(text)
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })
}
