// One place that decides two things about a payment seen more than once (a UPI app notification, the bank's SMS, a shared receipt,
// a statement row): whether it is the SAME payment, and what the later sighting adds to the entry already saved.
// Pure functions: they read and return data, they never write. Callers (autocapture, bulk import) apply the patch.
import { GENERIC_PAYEE, standsForAnyone } from '../payees/payeeGuess'
import { normName } from '../payees/peopleMatch'
import { isMerchantApp, isMerchantReceipt } from '../payees/merchant'
import { isTransferCategory } from '../accounts/accounts'
import { sameDay } from '../core/format'
import type { NewTransaction, Transaction } from '../core/types'

export type SeenKind = 'screen' | 'bank' | 'email'
type Incoming = NewTransaction & { timestamp: number }

/** Same amount and direction within 15 minutes = the same payment seen twice. */
export const WINDOW = 15 * 60000
/** An app re-posting its own notification arrives within this long of the first. */
const REPOST = 2 * 60000

const named = (s?: string) => !!s && !standsForAnyone(s)
/** Two references say "different payments" only when they are the same kind: an app's own order number and the bank's 12-digit UPI reference can both belong to one. */
export const refsDiffer = (a?: string, b?: string) => !!a && !!b && a !== b && a.length === b.length
const kindOf = (x: { seenIn?: SeenKind[] }) => x.seenIn?.[0]

/** "Rahul" (from a UPI id) and "Rahul Sharma" (from the app) are one person; "Ram" and "Raman" are too short to say. */
export function alike(a: string, b: string) {
  const p = normName(a), q = normName(b)
  return p === q || (Math.min(p.length, q.length) >= 4 && (p.startsWith(q) || q.startsWith(p)))
}

/** The saved entry that `t` is another sighting of, or undefined when `t` is a new payment. */
export function findSamePayment(list: Transaction[], t: Incoming, window = WINDOW): Transaction | undefined {
  // the bank's reference number settles it: the same number is the same payment, a different one is not
  if (t.ref) { const byRef = list.find((x) => x.ref === t.ref); if (byRef) return byRef }
  const sale = isMerchantApp(t.paymentApp) && t.paymentType === 'CREDIT'
  const hits = list.filter((x) => {
    if (refsDiffer(x.ref, t.ref) || x.paymentAmount !== t.paymentAmount || x.paymentType !== t.paymentType) return false
    // a message that only gives the date (UCO, read the next morning) is the same payment any time that day
    if (!(x.timeUnknown || t.timeUnknown ? sameDay(x.timestamp, t.timestamp) : Math.abs(x.timestamp - t.timestamp) <= window)) return false
    // two sales of the same amount a few minutes apart are two customers, not one payment seen twice
    if (sale && isMerchantReceipt(x)) return false
    // different accounts are different payments (₹40 from UCO and ₹40 from Kotak)
    if (x.paymentMethodId && t.paymentMethodId && x.paymentMethodId !== t.paymentMethodId) return false
    // so are two named, different payees
    const names = [x.rawReceiver ?? x.paymentReceiver, x.paymentReceiver]
    if (named(names[0]) && named(t.paymentReceiver) && !names.some((n) => alike(n, t.paymentReceiver))) return false
    // a second e-mail with nothing else to tell it apart is a second payment, even when an SMS or an app already completed the first
    if (kindOf(t) === 'email' && x.seenIn?.includes('email') && !(named(x.paymentReceiver) && named(t.paymentReceiver))) return false
    // one source never repeats itself (two UCO messages are two payments), unless it is the same named payee again within two
    // minutes (an app re-posting its notification) or the same receipt shared twice
    const sameSource = kindOf(x) && kindOf(x) === kindOf(t) && (x.paymentMethodId ?? '') === (t.paymentMethodId ?? '') && (x.paymentApp ?? '') === (t.paymentApp ?? '')
    const repeat = named(x.paymentReceiver) && named(t.paymentReceiver) && alike(x.paymentReceiver, t.paymentReceiver) && (kindOf(x) === 'screen' || Math.abs(x.timestamp - t.timestamp) <= REPOST)
    return !sameSource || repeat
  })
  // several could fit (three ₹20 payments in a day): the one under the same name wins, then the nearest in time
  const rank = (x: Transaction) => (named(x.paymentReceiver) && named(t.paymentReceiver) ? 0 : 1)
  return hits.sort((a, b) => rank(a) - rank(b) || Math.abs(a.timestamp - t.timestamp) - Math.abs(b.timestamp - t.timestamp))[0]
}

/**
 * What a later sighting of the same payment adds to the saved entry: only what the entry is missing, or knew less well.
 * The user's own edits win: a reviewed entry keeps its name, and nothing already filled in is replaced except a nameless
 * label, a generic app label ("Bank app") and a date-only time.
 */
export function completionPatch(saved: Transaction, seen: NewTransaction, kind?: SeenKind): Partial<Transaction> {
  const patch: Partial<Transaction> = {}
  // the bank's message came first and only knows the bank: the app you paid with (Paytm, PhonePe...) replaces a blank or generic label
  if ((!saved.paymentApp || saved.paymentApp === 'Bank app' || saved.paymentApp === 'Other') && seen.paymentApp && seen.paymentApp !== 'Bank app') patch.paymentApp = seen.paymentApp
  if (!saved.paymentMethodId && seen.paymentMethodId) patch.paymentMethodId = seen.paymentMethodId
  // a bank name is only kept when no saved account says it better
  if (!saved.bank && seen.bank && !saved.paymentMethodId && !seen.paymentMethodId) patch.bank = seen.bank
  // the bank's 12-digit UPI reference replaces an app's own order number: it is the one the other messages carry
  if (seen.ref && (!saved.ref || (saved.ref.length !== 12 && seen.ref.length === 12))) patch.ref = seen.ref
  if (!saved.payeeId && seen.payeeId) patch.payeeId = seen.payeeId
  if (!saved.paymentSource && seen.paymentSource) patch.paymentSource = seen.paymentSource
  // a date-only entry (read the next morning, or from a statement) takes the exact time from a receipt that has one
  if (saved.timeUnknown && !seen.timeUnknown && seen.timestamp) { patch.timestamp = seen.timestamp; patch.timeUnknown = undefined }
  // the same reference is certainly the same payment, so what the receipt prints corrects what the app got wrong when it saved the entry
  // (the day it was shared instead of the day it was paid, "₹206" read as "7206"). An entry you reviewed is left as it is, and so is one whose old
  // screen was only opened again in the payment app: that carries the time it was looked at.
  if (kind === 'screen' && !seen.autoCaptured && !saved.reviewed && seen.ref && seen.ref === saved.ref) {
    if (!seen.timeUnknown && seen.timestamp && Math.abs(seen.timestamp - saved.timestamp) > WINDOW) { patch.timestamp = seen.timestamp; patch.timeUnknown = undefined }
    if ([`7${seen.paymentAmount}`, `2${seen.paymentAmount}`].includes(String(saved.paymentAmount)) && !saved.seenIn?.includes('bank')) patch.paymentAmount = seen.paymentAmount
  }
  // the other source saw the same payment: the screen and the bank agree
  if (kind && !(saved.seenIn ?? []).includes(kind)) patch.seenIn = [...(saved.seenIn ?? []), kind]

  // the payee's real name replaces a nameless bank label, or a name the app only guessed for one
  // ("Razorpay", "HDFC Bank", "UPI" name who carried the money, not who got it; if you reviewed one of those it stays)
  const carrier = !saved.reviewed && standsForAnyone(saved.paymentReceiver)
  const nameless = carrier || GENERIC_PAYEE.test(saved.paymentReceiver) || (!!saved.rawReceiver && GENERIC_PAYEE.test(saved.rawReceiver))
  const better = named(seen.paymentReceiver) && seen.paymentReceiver !== saved.paymentReceiver
  // "Rahul" from the bank's UPI id, "Rahul Sharma" from the app: keep the fuller name, unless the user already looked at the entry
  const fuller = !saved.reviewed && better && alike(saved.paymentReceiver, seen.paymentReceiver) && normName(seen.paymentReceiver).length > normName(saved.paymentReceiver).length
  if ((nameless && better) || fuller) {
    patch.paymentReceiver = seen.paymentReceiver
    patch.rawReceiver = undefined
  }
  if (patch.paymentReceiver || (named(seen.paymentReceiver) && alike(saved.paymentReceiver, seen.paymentReceiver))) {
    // a name makes a real category possible: only an entry still unsorted, or sorted by "Amazon" alone (Shopping), is re-filed, never one the user sorted
    const unsorted = /^(?:Others|Other income)$/
    const byApp = /^amazon/i.test(saved.paymentReceiver) && saved.paymentCategory === 'Shopping'
    if (!saved.reviewed && (unsorted.test(saved.paymentCategory) || byApp) && seen.paymentCategory && !unsorted.test(seen.paymentCategory) && !isTransferCategory(seen.paymentCategory)) patch.paymentCategory = seen.paymentCategory
  }
  return patch
}

/** What an entry gained from a later sighting, in words for the "Entry updated" message. */
export function describeUpdate(before: Transaction, after: Transaction): string[] {
  const fields: [keyof Transaction, string][] = [
    ['paymentAmount', 'amount'], ['paymentReceiver', 'name'], ['paymentCategory', 'category'], ['paymentApp', 'payment app'], ['paymentMethodId', 'account'], ['bank', 'bank'], ['ref', 'reference'], ['payeeId', 'UPI ID'], ['timestamp', 'date and time'],
  ]
  return fields.filter(([k]) => before[k] !== after[k]).map(([, label]) => label)
}
