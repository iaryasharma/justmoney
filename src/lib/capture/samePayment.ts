// One place that decides two things about a payment seen more than once (a UPI app notification, the bank's SMS, a shared receipt,
// a statement row): whether it is the SAME payment, and what the later sighting adds to the entry already saved.
// Pure functions: they read and return data, they never write. Callers (autocapture, bulk import) apply the patch.
import { GENERIC_PAYEE } from '../payees/payeeGuess'
import { normName } from '../payees/peopleMatch'
import { isMerchantApp, isMerchantReceipt } from '../payees/merchant'
import { isTransferCategory } from '../accounts/accounts'
import { sameDay } from '../core/format'
import type { NewTransaction, Transaction } from '../core/types'

export type SeenKind = 'screen' | 'bank'
type Incoming = NewTransaction & { timestamp: number }

/** Same amount and direction within 15 minutes = the same payment seen twice. */
export const WINDOW = 15 * 60000
/** An app re-posting its own notification arrives within this long of the first. */
const REPOST = 2 * 60000

const named = (s?: string) => !!s && !GENERIC_PAYEE.test(s.trim())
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
  return list.find((x) => {
    if ((x.ref && t.ref) || x.paymentAmount !== t.paymentAmount || x.paymentType !== t.paymentType) return false
    // a message that only gives the date (UCO, read the next morning) is the same payment any time that day
    if (!(x.timeUnknown || t.timeUnknown ? sameDay(x.timestamp, t.timestamp) : Math.abs(x.timestamp - t.timestamp) <= window)) return false
    // two sales of the same amount a few minutes apart are two customers, not one payment seen twice
    if (sale && isMerchantReceipt(x)) return false
    // different accounts are different payments (₹40 from UCO and ₹40 from Kotak)
    if (x.paymentMethodId && t.paymentMethodId && x.paymentMethodId !== t.paymentMethodId) return false
    // so are two named, different payees
    const names = [x.rawReceiver ?? x.paymentReceiver, x.paymentReceiver]
    if (named(names[0]) && named(t.paymentReceiver) && !names.some((n) => alike(n, t.paymentReceiver))) return false
    // one source never repeats itself (two UCO messages are two payments), unless it is the same named payee again within two
    // minutes (an app re-posting its notification) or the same receipt shared twice
    const sameSource = kindOf(x) && kindOf(x) === kindOf(t) && (x.paymentMethodId ?? '') === (t.paymentMethodId ?? '') && (x.paymentApp ?? '') === (t.paymentApp ?? '')
    const repeat = named(x.paymentReceiver) && named(t.paymentReceiver) && alike(x.paymentReceiver, t.paymentReceiver) && (kindOf(x) === 'screen' || Math.abs(x.timestamp - t.timestamp) <= REPOST)
    return !sameSource || repeat
  })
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
  if (!saved.ref && seen.ref) patch.ref = seen.ref
  if (!saved.payeeId && seen.payeeId) patch.payeeId = seen.payeeId
  if (!saved.paymentSource && seen.paymentSource) patch.paymentSource = seen.paymentSource
  // a date-only entry (read the next morning, or from a statement) takes the exact time from a receipt that has one
  if (saved.timeUnknown && !seen.timeUnknown && seen.timestamp) { patch.timestamp = seen.timestamp; patch.timeUnknown = undefined }
  // the other source saw the same payment: the screen and the bank agree
  if (kind && !(saved.seenIn ?? []).includes(kind)) patch.seenIn = [...(saved.seenIn ?? []), kind]

  // the payee's real name replaces a nameless bank label, or a name the app only guessed for one
  const nameless = GENERIC_PAYEE.test(saved.paymentReceiver) || (!!saved.rawReceiver && GENERIC_PAYEE.test(saved.rawReceiver))
  const better = named(seen.paymentReceiver) && seen.paymentReceiver !== saved.paymentReceiver
  // "Rahul" from the bank's UPI id, "Rahul Sharma" from the app: keep the fuller name, unless the user already looked at the entry
  const fuller = !saved.reviewed && better && alike(saved.paymentReceiver, seen.paymentReceiver) && normName(seen.paymentReceiver).length > normName(saved.paymentReceiver).length
  if ((nameless && better) || fuller) {
    patch.paymentReceiver = seen.paymentReceiver
    patch.rawReceiver = undefined
    // a name makes a real category possible: only an entry still filed under "Others" is re-filed, never one the user sorted
    if (!saved.reviewed && saved.paymentCategory === 'Others' && seen.paymentCategory && seen.paymentCategory !== 'Others' && !isTransferCategory(seen.paymentCategory)) patch.paymentCategory = seen.paymentCategory
  }
  return patch
}
