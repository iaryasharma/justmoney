import { read, KEYS } from './storage'
import type { User } from './types'

export const getCurrency = () => read<User | null>(KEYS.user, null)?.currency || 'INR'
const localeFor = (c: string) => (c === 'INR' ? 'en-IN' : 'en-US')

export function formatPrice(amount: number, opts: { round?: boolean; currency?: string } = {}) {
  const currency = opts.currency ?? getCurrency()
  const v = opts.round ? Math.round(amount) : amount
  try {
    return new Intl.NumberFormat(localeFor(currency), {
      style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2,
    }).format(v)
  } catch {
    return `${currency} ${v.toLocaleString('en-US')}`
  }
}

/** A whole-rupee price ("₹1,250"): the form every list, card and chart uses. */
export const formatRound = (amount: number) => formatPrice(amount, { round: true })

/** "swiggy order" / "SWIGGY ORDER" → "Swiggy Order". */
export const titleCase = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())

/** Title case only for text that is all capitals or all lower case (a bank's SHOUTING); a name already written with care is kept as it is. */
export const smartTitle = (s: string) => (s === s.toUpperCase() || s === s.toLowerCase() ? titleCase(s) : s)

/** "1,250.50" → 1250.5. */
export const parseAmount = (s: string) => Number(s.replace(/,/g, ''))

/** "10k" → 10000, "1.5 lakh" → 150000, "2,500" → 2500. NaN when the text is not just an amount. */
export function expandAmount(s: string): number {
  const m = s.replace(/,/g, '').replace(/^\s*(?:₹|rs\.?|inr)|(?:rs\.?|inr)\s*$/gi, (x, at: number) => (at && /[a-z]/i.test(s.replace(/,/g, '')[at - 1]) ? x : '')).trim().match(/^(\d+(?:\.\d+)?)\s*(k|thousand|l|lac|lakhs?|cr|crores?)?$/i)
  if (!m) return NaN
  const mult = !m[2] ? 1 : /^[kt]/i.test(m[2]) ? 1000 : /^c/i.test(m[2]) ? 10000000 : 100000
  return Math.round(Number(m[1]) * mult * 100) / 100
}

/** "1 entry", "2 entries": the count with the right word. Pass the plural when it is not just an "s". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** True when both times fall on the same calendar day (local time). */
export const sameDay = (a: number | Date, b: number | Date) => new Date(a).toDateString() === new Date(b).toDateString()

export function currencySymbol(currency = getCurrency()) {
  try {
    return new Intl.NumberFormat(localeFor(currency), { style: 'currency', currency })
      .formatToParts(0).find((p) => p.type === 'currency')?.value ?? currency
  } catch {
    return currency
  }
}

const trim = (n: number) => String(Math.round(n * 100) / 100)

export function formatPriceCompact(amount: number, currency = getCurrency()) {
  const s = currencySymbol(currency)
  const a = Math.abs(amount)
  const sign = amount < 0 ? '-' : ''
  if (currency === 'INR') {
    if (a >= 1e7) return `${sign}${s}${trim(a / 1e7)}Cr`
    if (a >= 1e5) return `${sign}${s}${trim(a / 1e5)}L`
  } else {
    if (a >= 1e9) return `${sign}${s}${trim(a / 1e9)}B`
    if (a >= 1e6) return `${sign}${s}${trim(a / 1e6)}M`
    if (a >= 1e3) return `${sign}${s}${trim(a / 1e3)}K`
  }
  return formatPrice(amount, { round: true, currency })
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const monthShort = (m: number) => MONTHS[m]

/** "Oct 05, 2:30 PM" — or just "Oct 05" when only the date is known (e.g. statement rows). */
export function formatDateTime(ts: number, dateOnly = false) {
  const d = new Date(ts)
  if (dateOnly) return `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2, '0')}${d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : ''}`
  const h = d.getHours() % 12 || 12
  return `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2, '0')}, ${h}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}

export function formatTime12(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

export function ordinal(n: number) {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return n + (s[(v - 20) % 10] || s[v] || s[0])
}

export const monthRange = (year: number, month: number) => ({
  start: new Date(year, month, 1).getTime(),
  end: new Date(year, month + 1, 1).getTime(),
})

export const monthKey = (year: number, month: number) => `${String(month + 1).padStart(2, '0')}-${year}`

/** yyyy-mm-ddThh:mm for <input type="datetime-local"> */
export function toLocalInput(ts: number) {
  const d = new Date(ts - new Date(ts).getTimezoneOffset() * 60000)
  return d.toISOString().slice(0, 16)
}

export const CURRENCIES: [string, string][] = [
  ['INR', 'Indian Rupee'], ['USD', 'US Dollar'], ['EUR', 'Euro'], ['GBP', 'British Pound'],
  ['AED', 'UAE Dirham'], ['AUD', 'Australian Dollar'], ['CAD', 'Canadian Dollar'], ['SGD', 'Singapore Dollar'],
  ['JPY', 'Japanese Yen'], ['CNY', 'Chinese Yuan'], ['CHF', 'Swiss Franc'], ['SAR', 'Saudi Riyal'],
  ['NZD', 'New Zealand Dollar'], ['HKD', 'Hong Kong Dollar'], ['SEK', 'Swedish Krona'], ['NOK', 'Norwegian Krone'],
  ['DKK', 'Danish Krone'], ['ZAR', 'South African Rand'], ['BRL', 'Brazilian Real'], ['MXN', 'Mexican Peso'],
  ['KRW', 'South Korean Won'], ['IDR', 'Indonesian Rupiah'], ['MYR', 'Malaysian Ringgit'], ['THB', 'Thai Baht'],
  ['PHP', 'Philippine Peso'], ['VND', 'Vietnamese Dong'], ['BDT', 'Bangladeshi Taka'], ['PKR', 'Pakistani Rupee'],
  ['LKR', 'Sri Lankan Rupee'], ['NPR', 'Nepalese Rupee'], ['QAR', 'Qatari Riyal'], ['KWD', 'Kuwaiti Dinar'],
  ['OMR', 'Omani Rial'], ['BHD', 'Bahraini Dinar'], ['TRY', 'Turkish Lira'], ['RUB', 'Russian Ruble'],
  ['PLN', 'Polish Zloty'], ['ILS', 'Israeli Shekel'], ['EGP', 'Egyptian Pound'], ['NGN', 'Nigerian Naira'],
  ['KES', 'Kenyan Shilling'],
]
