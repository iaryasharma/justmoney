// Turns on-device OCR of a payment screenshot or receipt into a transaction.
// Works on GPay / PhonePe / Paytm / BHIM / bank-app success screens, "received
// money" screens, food-delivery and shopping order summaries, and printed bills.
import { guessCategory } from './ai'
import { buildVendorCategoryMap, isBlockEvent } from '../core/data'
import { guessIncomeCategory } from '../core/money'
import { detectAccount, detectBank, detectUpiApp, ownBank } from '../accounts/accounts'
import { payeeIdOf, refOf } from './sms'
import { standsForAnyone } from '../payees/payeeGuess'
import type { NewTransaction, PaymentSource } from '../core/types'
import { titleCase, smartTitle, parseAmount } from '../core/format'

export interface OcrLine { text: string; top: number; left: number; height: number }
export interface OcrResult { text: string; lines: OcrLine[] }

export interface ScreenshotParse {
  tx: NewTransaction | null
  /** high: amount, payee and a success/total marker were all found; low: a guess worth reviewing. */
  confidence: 'high' | 'low' | 'none'
  /** The screenshot shows a failed, pending or not yet made payment, which shouldn't be recorded. */
  failed?: boolean
  /** Worth a look before trusting it: the amount may start with a "₹" read as a 7 or a 2, or the bill may not be paid yet. */
  check?: boolean
  kind: 'payment' | 'receipt' | 'unknown'
}

const MON = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const CUR = String.raw`(?:₹|rs\.?|inr)`
const NUM = String.raw`(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)`

const SUCCESS = /\b(paid|completed|successful(?:ly)?|success|sent|debited|payment done|transaction successful|money sent|received|credited)\b/i
const FAILED = /\b(failed|declined|unsuccessful|payment pending|is pending|transaction pending|cancelled|reversed)\b/i
// GPay prints only "Received" over the amount with "From <payer>" below; PhonePe prints "Payment Received"
const CREDIT = /\b(received from|money received|you received|received ₹|received successfully|credited to your|refund(?:ed)? to|cashback received)\b|^\s*(?:payment\s+)?received\s*(?:[₹:]|$)/im
const REFUND = /^\s*(?:refund\s+(?:successful|completed|received|credited|processed)|(?:amount\s+)?refunded)\b/im
/** A payment you made. An advert on its screen ("you received ₹5 cashback") does not turn it into income. */
const PAID_OUT = /\b(?:paid\s+(?:successfully|to)|sent\s+(?:successfully|to)|money\s+sent|debited\s+from)\b/i
/** A cart, a payment page or a request: nothing has been paid yet. */
const NOT_PAID = /\b(?:proceed\s+to\s+(?:pay|checkout|buy)|place\s+(?:your\s+)?order|select\s+(?:a\s+)?payment\s+(?:method|option)|(?:swipe|slide)\s+to\s+pay|enter\s+(?:your\s+)?upi\s+pin|requested\s+(?:₹|rs|inr|money)|(?:payment|transaction)\s+(?:is\s+)?(?:processing|in\s+progress|on\s+hold)|(?:is\s+)?being\s+processed)\b/i
const DUE = /\b(?:due\s+(?:date|on|by)|pay\s+(?:by|before|now))\b/i
const DONE = /\b(?:paid|completed|success(?:ful(?:ly)?)?|sent|debited|credited|delivered|order\s+placed)\b/i
/** The lines that name the final amount, surest first. */
const TOTAL_KEYS: RegExp[] = [
  /\bgrand\s*total\b/i, /\b(?:bill|order|invoice|cart)\s*total\b/i, /\btotal\s*(?:amount\s*)?paid\b|\bamount\s*paid\b/i,
  /\bnet\s*(?:amount|payable|total|amt)\b|\b(?:total\s*)?(?:amount\s*)?payable\b|\btotal\s*(?:amount|amt|due|bill|fare)\b|\bamount\s*due\b/i, /\bto\s*pay\b/i,
]
const BARE_TOTAL = /\btotal\b/i
const AMOUNT_KEY = /\b(?:amount|amt)\b/i
/** "Sub Total", "Total Qty", "Total Tax", "Total savings" are parts of a bill, not what was paid. */
const NOT_TOTAL = /\b(?:item|sub)\s*-?\s*total\b|\btotal\s*(?:no\.?\s*of\s*)?(?:qty|quantity|items?|units?|tax(?:es)?|gst|cgst|sgst|igst|discount|savings?|saved|mrp)\b|\b(?:in\s+words|before\s+tax|taxable|discount|saved)\b/i
const NOISE = /^(completed|successful|success|paid|done|share|split|view details|transaction (?:id|details)|upi transaction id|google transaction id|utr|ref(?:erence)?(?: no\.?)?|banking name|from|to|paid to|sent to|received from|debited from|credited to|powered by.*|.*\bupi\b.*id.*|pay|home|help|sale|back|close|rewards|account|banking|delivered|arrived|order placed)$/i


/** Amounts on a line; `marked` ones carry a currency sign. Skips ids, phone numbers, years and times. */
function amountsIn(line: string) {
  const out: { value: number; marked: boolean }[] = []
  const re = new RegExp(String.raw`(${CUR})?\s*${NUM}`, 'gi')
  // "206 .86" and "206,86" are how the text reader sometimes sees "206.86"
  line = line.replace(/(\d)\s+\.(\d{2})\b|(\d)\.\s+(\d{2})$/g, '$1$3.$2$4').replace(/^(\D{0,4}\d{1,3}),(\d{2})$/, '$1.$2')
  for (const m of line.matchAll(re)) {
    const raw = m[2]
    const after = line.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 3)
    const before = line.slice(Math.max(0, (m.index ?? 0) - 1), m.index ?? 0)
    if (/^\s?:\d/.test(after) || /^:\d/.test(after) || /:$/.test(before)) continue // time like 10:22
    if (!m[1] && /^\d{9,}$/.test(raw)) continue // transaction ids, phone numbers
    if (!m[1] && /^(19|20)\d{2}$/.test(raw)) continue // years
    const value = parseAmount(raw)
    if (!(value > 0) || value > 1e8) continue
    out.push({ value, marked: !!m[1] })
  }
  return out
}

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}
const SCALES: Record<string, number> = { hundred: 100, thousand: 1000, lakh: 100000, lakhs: 100000, lac: 100000, crore: 10000000, crores: 10000000 }

/** "Three Hundred Twenty Nine" → 329 (Indian scales: lakh, crore). NaN when a word is not a number word. */
export function wordsToNumber(s: string) {
  let total = 0, part = 0
  for (const w of s.toLowerCase().replace(/-/g, ' ').split(/\s+/).filter((x) => x && x !== 'and')) {
    if (w in UNITS) part += UNITS[w]
    else if (w === 'hundred') part = (part || 1) * 100
    else if (w in SCALES) { total += (part || 1) * SCALES[w]; part = 0 }
    else return NaN
  }
  return total + part
}

/**
 * The amount written out ("Rupees Three Hundred Twenty Nine Only", Paytm). The phone's text reader has no "₹", and in Paytm's font
 * reads it as a 7 ("₹329" → "7329"), so the words, which it reads cleanly, are the amount whenever they are there.
 */
export function amountInWords(text: string) {
  const m = text.replace(/\s+/g, ' ').match(/\b(?:rupees|rs\.?|inr)\s+([a-z -]+?)(?:\s+and\s+([a-z -]+?)\s+paise)?\s+only\b/i)
  if (!m) return 0
  const rupees = wordsToNumber(m[1]), paise = m[2] ? wordsToNumber(m[2]) : 0
  return rupees > 0 && paise >= 0 && paise < 100 ? rupees + paise / 100 : 0
}

function cleanName(s: string) {
  let n = s.replace(/\(.*?\)/g, ' ').replace(/[|•·]/g, ' ').replace(/\s+/g, ' ').trim()
  if (n.includes('@')) n = n.split('@')[0].replace(/[._-]+/g, ' ').replace(/\d+/g, ' ').trim() // UPI id → name part
  n = n.replace(/^(mr|ms|mrs|m\/s)\.?\s+/i, '').replace(/[:\-–]+$/, '').trim()
  if (!/[a-z]{2}/i.test(n) || NOISE.test(n) || amountsIn(n).some((a) => a.marked)) return ''
  if (n.length > 40) n = n.slice(0, 40).trim()
  return smartTitle(n)
}

const inColumn = (a: OcrLine, b: OcrLine) => b.top > a.top + a.height / 2 && Math.abs(b.left - a.left) < Math.max(a.height, b.height)
/** Another label stands beside this one, so each has its value below it. */
const isLabelRow = (page: OcrLine[], i: number) => page.some((l, k) => k !== i && l.left > page[i].left && Math.abs(l.top - page[i].top) < page[i].height / 2)

/** "BK" in the round picture beside "Burger King". */
const isInitials = (l: string, beside: (string | undefined)[]) => {
  const x = l.trim().toLowerCase()
  return /^[a-z]{1,3}$/.test(x) && beside.some((n) => !!n && n.trim().length > 3 && n.trim().toLowerCase().split(/\s+/).map((w) => w[0]).join('').startsWith(x))
}

/** Who a bill or a bill payment is from, where it says so ("Sold by: …", "Biller …"). */
const SELLER = /^(?:sold\s+by|biller(?:\s+name)?|merchant(?:\s+name)?|seller(?:\s+name)?|restaurant(?:\s+name)?|store(?:\s+name)?|order(?:ed)?\s+from|billed\s+by|payee(?:\s+name)?|banking\s+name|beneficiary(?:\s+name)?)(?:\s*[:-]\s*|\s+|$)(.*)$/i
function sellerOf(all: string[]) {
  const lines = all.filter((l) => /[a-z0-9]/i.test(l)) // a ":" can be a line of its own
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(SELLER)
    const n = m && (cleanName(m[1]) || cleanName(lines[i + 1] ?? ''))
    if (n) return n
  }
  return ''
}

function payeeOf(page: OcrLine[], credit: boolean): string {
  const lines = page.map((l) => l.text.trim())
  const lead = credit
    ? /^(?:received from|money received from|refund(?:ed)? from|(?:received|got)\s+(?:₹|rs\.?|inr)\s?[\d,.]+\s+from|from)\b\s*:?\s*(.*)$/i
    : /^(?:paid (?:successfully )?to|(?:you\s+)?(?:paid|sent|payment of)\s+(?:₹|rs\.?|inr)\s?[\d,.]+\s+(?:successfully\s+)?to|sent to|payment to|paying|transferred to|to)\b\s*:?\s*(.*)$/i
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(lead)
    if (!m || /^(?:me|upi\s*id|vpa)\b/i.test(m[1] ?? '')) continue // "to me" is a mail app's header
    const same = cleanName(m[1] ?? '')
    if (same) {
      // a long name wraps onto the next line ("To: Samarth Kailash" / "Magar") when what follows is the UPI id or account line
      const cont = (lines[i + 1] ?? '').trim()
      if (/^[A-Za-z][A-Za-z.'-]{1,20}(?: [A-Za-z][A-Za-z.'-]{1,20})?$/.test(cont) && !/^(?:upi|from|to|message|ref|date|bank|paid|sent|completed|successful|powered|transaction|debited|credited)\b/i.test(cont)
        && /^(?:upi id|vpa|a\/c|account|[*•x]{2,}\S*@)/i.test((lines[i + 2] ?? '').trim())) return `${same} ${cleanName(cont) || cont}`.trim()
      return same
    }
    // in two columns the value is under its own label, not beside it under the next one ("To UPI ID | Remarks")
    const under = page.slice(i + 1).filter((l) => inColumn(page[i], l)).map((l) => l.text.trim())
    const near = lines.slice(i + 1, i + 5)
    const after = (near.includes(under[0]) && isLabelRow(page, i) ? under : near).filter((l, k, all) => !isInitials(l, [all[k - 1], all[k + 1]]))
    for (const next of after.slice(0, 2)) {
      const n = cleanName(next)
      if (n) return n
    }
  }
  return ''
}

const KNOWN = /\b(swiggy|zomato|uber|ola|rapido|blinkit|zepto|bigbasket|instamart|dmart|amazon|flipkart|myntra|ajio|meesho|netflix|spotify|hotstar|starbucks|domino'?s|kfc|mcdonald'?s|irctc|indigo|airtel|jio|apollo|pharmeasy|nykaa|bookmyshow|makemytrip|dunzo|reliance|tata ?cliq|croma|bigbazaar)\b/i

function merchantForReceipt(lines: string[], isPayment: boolean) {
  // "Amazon Pay" is the app, not the shop. A payment screen also carries adverts ("50% off on Blinkit"), so there a brand counts only as a line of its own
  const app = (l: string) => standsForAnyone(l) && !/^amazon$/i.test(l.trim()) // "Amazon" alone can be the shop
  const from = isPayment ? lines.filter((l) => !app(l) && l.trim().split(/\s+/).length <= 3 && !/%|\b(?:off|offers?|cashback|win|get|flat|save|order|shop)\b/i.test(l)).join('\n')
    : lines.filter((l) => !/\b(?:order\s+(?:on|online|via|us)|also\s+(?:on|available)|available\s+on|find\s+us|follow\s+us|download|partners?|paid\s+(?:via|by|using))\b|%/i.test(l)).join('\n')
  const known = from.replace(/amazon\s?pay/gi, ' ').match(KNOWN)?.[0]
  if (known) return titleCase(known)
  const seller = sellerOf(lines)
  if (seller) return seller
  for (const l of lines.slice(0, 8)) {
    if (/\b(order|invoice|bill|receipt|tax|gst(?:in)?|date|time|table|summary|details|welcome|thank|thanks|delivered|original|duplicate|copy|phone|mobile|tel|fssai|road|street|nagar)\b|www\.|\.com\b|\d{5,}/i.test(l)) continue
    const n = cleanName(l)
    if (n && n.length >= 3 && !standsForAnyone(n) && !SUCCESS.test(l)) return n
  }
  return ''
}

/** When the payment happened; `hasTime` is false when the screenshot shows only the date. */
export function parseDate(text: string): { ts: number; hasTime: boolean } | undefined {
  // the day a bill is due, or a card expires, is not when it was paid
  const t = text.replace(/\b(?:due|expiry|valid|expires?|delivery\s+by|next)\s*(?:date|on|by|till|upto|until)?\s*[:-]?\s*\d{1,2}[\s/.-]+(?:\d{1,2}|[a-z]{3,9})[\s/.,-]+\d{2,4}/gi, ' ').replace(/\s+/g, ' ')
  const now = new Date()
  const make = (y: string | undefined, m: number, d: string, hh?: string, mm?: string, ap?: string) => {
    let h = hh ? Number(hh) : 12
    if (ap) { const pm = /p/i.test(ap); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0 }
    let year = y ? Number(y) : now.getFullYear()
    if (year < 100) year += 2000
    if (!y && new Date(year, m, Number(d)) > now) year--
    const dt = new Date(year, m, Number(d), h, mm ? Number(mm) : 0)
    // "88 May" or a day that has not come yet is a misreading, or some other number beside a word
    return m >= 0 && m < 12 && dt.getDate() === Number(d) && h < 24 && year > 2000 && dt.getTime() < now.getTime() + 86400000 ? { ts: dt.getTime(), hasTime: !!hh } : undefined
  }
  const mon = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase())
  const TIME = String.raw`(?:\s*[,|•·-]?\s*(?:at\s*|time\s*:?\s*)?(\d{1,2})[:.](\d{2})(?::\d{2})?\s*([ap]\.?m)?\b)?`
  const shapes: [string, (m: RegExpMatchArray) => ReturnType<typeof make>][] = [
    // "10:22 am on 27 Oct 2026" (PhonePe)
    [String.raw`\b(\d{1,2}):(\d{2})\s*([ap]m)?\s*(?:on|,)?\s*(\d{1,2})\s+(${MON})\b\.?,?\s*(\d{4})?`, (m) => make(m[6], mon(m[5]), m[4], m[1], m[2], m[3])],
    // "27 Oct 2026, 10:22 am", "27th October 2026 at 10:22 PM", "27-Oct-26", "27 Oct, 10:22 AM"
    [String.raw`\b(\d{1,2})(?:st|nd|rd|th)?[\s-]*(${MON})\b\.?[,\s'’-]*(\d{4}|\d{2}(?![:\d]))?${TIME}`, (m) => make(m[3], mon(m[2]), m[1], m[4], m[5], m[6])],
    // "Oct 27, 2026 10:22 PM"
    [String.raw`\b(${MON})\b\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b,?\s*(\d{4})?${TIME}`, (m) => make(m[3], mon(m[1]), m[2], m[4], m[5], m[6])],
    // "2026-10-27 10:22"
    [String.raw`\b(20\d{2})[/.-](\d{1,2})[/.-](\d{1,2})(?:T|\b)${TIME}`, (m) => make(m[1], Number(m[2]) - 1, m[3], m[4], m[5], m[6])],
    // "27/10/2026 10:22", "27.10.26"
    [String.raw`\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b${TIME}`, (m) => make(m[3], Number(m[2]) - 1, m[1], m[4], m[5], m[6])],
  ]
  let dateOnly: ReturnType<typeof make>
  for (const [re, read] of shapes) {
    for (const m of t.matchAll(new RegExp(re, 'gi'))) {
      const d = read(m)
      if (d?.hasTime) return d
      dateOnly ??= d
    }
  }
  return dateOnly
}

/** The payee says it best; the rest of the page is next, without the words every bill has ("Bill No", "GST"). */
const categoryOf = (name: string, text: string) => {
  const byName = guessCategory(name)
  return byName !== 'Others' ? byName : guessCategory(text.replace(/\b(?:tax\s+)?(?:bill|invoice)\s*(?:no|number|date|total|details|summary|id|to)\b/gi, ' '))
}

/** Buttons and adverts on a payment screen ("Share Receipt", "Get assured cashback") say nothing about the payment. */
const withoutAdverts = (rows: string[]) => rows.filter((r) => !/\b(?:share|tag\s+to|split\s+this|personal\s+loan|pre-?approved|assured|offers?|win|earn|get|up\s?to|support)\b/i.test(r)).join('\n')

/** Your own bank: the one printed with a masked account ("UCO Bank - 1234", or the number on the line below). The other side's bank comes without one. */
function bankWithAccount(lines: OcrLine[]) {
  for (const l of lines) {
    if (/^(?:from|to)\b\s*:/i.test(l.text)) continue
    const bank = detectBank(l.text)
    if (bank && (/\d{4}\)?$/.test(l.text.trim()) || /^[x*•.\s-]{2,}\d{3,4}$/i.test(lines.find((x) => inColumn(l, x))?.text.trim() ?? ''))) return bank
  }
  return undefined
}

/** The other side's UPI id. Your own part of the page ("Paid from …" when you paid, "To …" when you were paid) is left out: your id must never be remembered as someone else's. */
function otherUpiId(lines: string[], credit: boolean) {
  const from = /^(?:(?:paid|debited|sent|transferred|received)\s+)?from\b|^debited\s+account/i, to = /^(?:(?:paid|sent|credited|transferred|deposited|payment)\s+(?:successfully\s+)?)?to\b|^banking\s+name/i
  const [own, theirs] = credit ? [to, from] : [from, to]
  let mine = false
  return payeeIdOf(lines.filter((l) => { if (own.test(l)) mine = true; else if (theirs.test(l)) mine = false; return !mine && !/[x*•]{3,}\S*@/i.test(l) }).join('\n'), credit)
}

function sourceOf(text: string): PaymentSource | undefined {
  if (/credit card|card ending|\bcc\b|credit a\/c/i.test(text)) return 'CREDIT_CARD'
  if (/debit card/i.test(text)) return 'DEBIT_CARD'
  if (/\bcash\b/i.test(text)) return 'CASH'
  if (/\bupi\b|\butr\b|debited from|@ok|@ybl|@paytm|@ibl|@axl|bank|a\/c|neft|imps/i.test(text)) return 'BANK'
  return undefined
}

/**
 * The page as rows: what stands side by side is one row, left to right ("Grand Total" … "₹651"), however the text reader grouped it.
 * The phone's own status bar (clock, network speed, battery) is left out: "88" there is not an amount or a day.
 */
function toRows(all: OcrLine[]): OcrLine[][] {
  const rows: OcrLine[][] = []
  for (const l of all.filter((x) => x.text.trim()).sort((a, b) => a.top - b.top || a.left - b.left)) {
    const row = rows[rows.length - 1], last = row?.[row.length - 1]
    const apart = last ? Math.abs(l.top + l.height / 2 - (last.top + last.height / 2)) : Infinity
    if (last && apart < Math.min(l.height, last.height) / 2) row.push(l)
    else rows.push([l])
  }
  rows.forEach((r) => r.sort((a, b) => a.left - b.left))
  const bottom = Math.max(...all.map((l) => l.top + l.height))
  const clock = rows.slice(0, 4).flat().find((l) => /^\d{1,2}[:.]\d{2}\b(?!\s*[ap]m).{0,24}$/i.test(l.text.trim()) && l.top < bottom * 0.05)
  if (!clock || rows.length < 6) return rows
  return rows.map((r) => r.filter((l) => Math.abs(l.top + l.height / 2 - (clock.top + clock.height / 2)) > clock.height * 1.2)).filter((r) => r.length)
}

/** The final amount of a bill: beside or under the surest "total" there is. */
function billTotal(rows: string[], keys: RegExp[]) {
  const at = (key: RegExp) => rows.flatMap((r, i) => {
    if (!key.test(r) || NOT_TOTAL.test(r)) return []
    const here = amountsIn(r.slice(r.search(key)).replace(key, ' '))
    // the number may stand alone on the next line, but not when that line is something else ("CGST 15.50")
    const next = rows[i + 1] ?? ''
    const from = here.length ? here : /[a-z]{4}/i.test(next.replace(/rupees|only/gi, '')) ? [] : amountsIn(next)
    return from.length ? [from[from.length - 1].value] : []
  })
  for (const key of keys) { const v = at(key); if (v.length) return v[v.length - 1] }
  return 0
}

export function parseScreenshot(ocr: OcrResult): ScreenshotParse {
  const grid = toRows(ocr.lines)
  const lines = grid.flat()
  const texts = lines.map((l) => l.text.trim())
  const rows = grid.map((r) => r.map((l) => l.text.trim()).join(' '))
  const text = rows.join('\n')
  if (!texts.length) return { tx: null, confidence: 'none', kind: 'unknown' }

  if (isBlockEvent(text)) return { tx: null, confidence: 'none', kind: 'unknown' } // IPO / mandate block or unblock
  if (FAILED.test(text) && !/\bsuccess/i.test(text)) return { tx: null, confidence: 'none', failed: true, kind: 'payment' }
  if (NOT_PAID.test(text) && !DONE.test(text)) return { tx: null, confidence: 'none', failed: true, kind: 'unknown' }
  // a list of many payments is not one payment
  if (rows.slice(0, 5).some((r) => /^(?:(?:transaction|payment)\s+history|(?:all|recent|your)\s+transactions|history|passbook)$/i.test(r)) && rows.filter((r) => amountsIn(r).some((a) => a.marked)).length > 2) return { tx: null, confidence: 'none', kind: 'unknown' }

  // Google Pay names the payer over the amount ("From …", "₹567") and never says "received"
  const big = lines.reduce((a, b) => (b.height > a.height && amountsIn(b.text).length ? b : a), { text: '', top: 0, left: 0, height: 0 })
  const named = lines.find((l) => l.top < big.top && /^(?:from|to)\b[\s:]+[a-z]/i.test(l.text.trim()))
  const fromAbove = !!named && /^from\b(?!.*\b(?:a\/c|account|bank)\b)/i.test(named.text.trim())
  const credit = REFUND.test(text) || (fromAbove && !PAID_OUT.test(text)) || (CREDIT.test(text) && (!PAID_OUT.test(text) || /\breceived\s+from\b/i.test(text)))
  const isPayment = /\b(paid to|sent to|(?:paid|sent|received) successfully|received from|(?:transaction|payment) successful|upi transaction id|utr|debited (?:from|account)|banking name|money sent)\b/i.test(text) || REFUND.test(text)
  const receiptKey = !isPayment && [...TOTAL_KEYS, BARE_TOTAL, AMOUNT_KEY, /\bpaid\s*via\b/i].some((r) => r.test(text))

  // ---- amount ----
  let amount = 0
  let amountUnsure = false
  if (receiptKey) amount = billTotal(rows, [...TOTAL_KEYS, BARE_TOTAL, AMOUNT_KEY])
  if (!amount) {
    // Payment apps print the amount in the biggest type on screen.
    const scored = lines.flatMap((l) => amountsIn(l.text).map((a) => ({ ...a, height: l.height, line: l.text.trim() })))
    const marked = scored.filter((a) => a.marked)
    // "₹" can also be read as a stray letter or sign ("R206.86", "?206.86")
    const bareBig = scored.filter((a) => !a.marked && /^[^\d\s]?\s*[\d,]+(\s?\.\s?\d{1,2})?$/.test(a.line))
    const tallest = (list: typeof scored) => list.reduce((a, b) => (b.height > a.height ? b : a))
    // the big number is the amount even when a small "₹50 cashback" further down is the only one with its sign read
    const pool = marked.length && !(bareBig.length && tallest(bareBig).height > tallest(marked).height * 1.4) ? marked : bareBig
    if (pool.length) {
      const best = tallest(pool)
      amount = best.value
      // "₹" is sometimes read as a leading "2" or "7" (₹330 → 7330): prefer the same number written elsewhere.
      if (!best.marked && /^[27]\d/.test(best.line)) {
        const alt = Number(String(best.value).slice(1))
        if (marked.some((m) => m.value === alt) || scored.some((s) => s.value === alt && s !== best)) amount = alt
        else amountUnsure = best.value >= 200 && !scored.some((s) => s.value === best.value && s !== best)
      }
    }
  }

  const spelled = amountInWords(texts.join(' '))
  if (spelled) { amount = spelled; amountUnsure = false }

  // ---- payee / merchant ----
  let receiver = payeeOf(lines, credit) || (isPayment ? sellerOf(texts) : '')
  if (!receiver) {
    const vpa = payeeIdOf(text, credit)
    receiver = (vpa && cleanName(vpa)) || merchantForReceipt(texts, isPayment)
  }

  if (!(amount > 0)) return { tx: null, confidence: 'none', kind: receiptKey ? 'receipt' : isPayment ? 'payment' : 'unknown' }

  const vendorMap = buildVendorCategoryMap()
  const name = receiver || (credit ? 'Money received' : 'Payment')
  const when = parseDate(text)
  const tx: NewTransaction = {
    paymentAmount: amount,
    paymentType: credit ? 'CREDIT' : 'DEBIT',
    paymentReceiver: name,
    paymentCategory: credit ? REFUND.test(text) ? 'Refund' : guessIncomeCategory(`${name} ${withoutAdverts(rows)}`) : (vendorMap[name] !== 'Others' && vendorMap[name]) || categoryOf(name, isPayment ? withoutAdverts(rows) : text),
    paymentSource: sourceOf(text),
    paymentMethodId: detectAccount(text) ?? undefined,
    paymentApp: detectUpiApp(text, name) ?? undefined,
    bank: bankWithAccount(lines) ?? ownBank(text) ?? undefined,
    timestamp: when?.ts,
    // the number can also stand under its label, with another column between them on the page
    ref: refOf(text) ?? refOf(lines.map((l) => `${l.text} ${lines.find((x) => inColumn(l, x))?.text ?? ''}`).join('\n\n')),
    payeeId: otherUpiId(texts, credit),
    ...(when && !when.hasTime ? { timeUnknown: true } : {}),
  }
  const marker = receiptKey || SUCCESS.test(text)
  return { tx, confidence: receiver && marker ? 'high' : 'low', ...(amountUnsure || (receiptKey && DUE.test(text) && !DONE.test(text)) ? { check: true } : {}), kind: receiptKey ? 'receipt' : isPayment ? 'payment' : 'unknown' }
}
