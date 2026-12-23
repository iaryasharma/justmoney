// Some banks (UCO, many others) say only "Credited with Rs.13,650 by UCO-UPI": no name. These entries get a plain label, and this suggests who it
// probably was, from your own history: the same amount paid or received before, and for money in, a similar amount around the same day of the month.
import type { Transaction } from '../core/types'

export const GENERIC_PAYEE = /^(?:payment|bank debit|bank credit|expense|money received|atm withdrawal|transfer)$/i
/** Who carried the money, not who got it: payment apps, the gateways shops use, QR-code ids and banks. */
const CARRIERS = [
  String.raw`amazon(?:\s?pay)?(?:\s+later)?`, String.raw`phone\s?pe`, String.raw`paytm(?:\s?qr)?`, 'one97', String.raw`google\s?pay`, String.raw`g\s?pay`, 'google india digital', 'bhim', 'cred', 'mobikwik', 'navi',
  'freecharge', String.raw`super\.?\s?money(?:\s+by\s+flipkart)?`, String.raw`whatsapp(?:\s?pay)?`, 'slice', 'pop', 'kiwi', String.raw`fam\s?pay`, 'jupiter', String.raw`fi(?:\s+money)?`, 'groww', String.raw`tata\s?neu`, 'simpl', String.raw`lazy\s?pay`,
  // these are shops too, so only their payment side counts
  String.raw`flipkart\s+(?:upi|pay)`, String.raw`airtel\s+(?:payments?\s+bank|thanks|upi)`, String.raw`jio\s?(?:payments?\s+bank|finance|pay|upi)`,
  'razorpay', 'payu', 'cashfree', String.raw`bill\s?desk`, 'ccavenue', 'juspay', String.raw`pine\s?labs`, 'easebuzz', 'instamojo', String.raw`bharat\s?pe`, 'vyapar', String.raw`eazy\s?pay`,
  String.raw`yono(?:\s+sbi)?`, 'sbi', 'hdfc', 'icici', 'axis', 'kotak', 'pnb', 'uco', String.raw`[a-z][a-z .&]*\sbank`,
].join('|')
const CARRIER = new RegExp(String.raw`^(?:${CARRIERS})(?:\s+(?:india|upi|payments?|bank|services?|software|communications?|solutions?|technologies|business|merchant|balance|pvt|private|ltd|limited)\.?)*$`, 'i')
const PLACEHOLDER = /^(?:upi|neft|imps|rtgs|pos|bank app|other|others|merchant|unknown|expense|customer payment|(?:upi|online|bank|merchant|qr)\s+(?:payment|transfer|transaction))$/i
/** A label that many different payees arrive under, so a name given to one payment says nothing about the next. */
export const standsForAnyone = (written: string) => [GENERIC_PAYEE, CARRIER, PLACEHOLDER].some((re) => re.test(written.trim()))
export const isUnnamed = (t: Pick<Transaction, 'paymentReceiver'>) => GENERIC_PAYEE.test(t.paymentReceiver.trim())

export function payeeSuggestions(t: Transaction, all: Transaction[], max = 3): string[] {
  const seen = new Map<string, { n: number; last: number }>()
  const dom = new Date(t.timestamp).getDate()
  for (const x of all) {
    if (x.id === t.id || isUnnamed(x) || x.paymentType !== t.paymentType) continue
    const same = Math.abs(x.paymentAmount - t.paymentAmount) < 0.5
    const alike = t.paymentType === 'CREDIT' && Math.abs(x.paymentAmount - t.paymentAmount) <= t.paymentAmount * 0.02 && Math.abs(new Date(x.timestamp).getDate() - dom) <= 3
    if (!same && !alike) continue
    const e = seen.get(x.paymentReceiver) ?? { n: 0, last: 0 }
    seen.set(x.paymentReceiver, { n: e.n + (same ? 2 : 1), last: Math.max(e.last, x.timestamp) })
  }
  return [...seen.entries()].sort((a, b) => b[1].n - a[1].n || b[1].last - a[1].last).slice(0, max).map(([name]) => name)
}
