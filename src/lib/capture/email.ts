// Bank alert e-mails: a mail app's notification, text you share, or a screenshot of the mail. Some banks stop SMS for small payments,
// and then the e-mail is the only message that carries the account and the reference. SMS reading does not change.
import { detectAccount, detectBank, ownBank } from '../accounts/accounts'
import { parseDate } from './screenshot'
import { hasTxnEvidence, parseBankSms } from './sms'
import type { NewTransaction } from '../core/types'

export const isMailApp = (pkg: string) => /^com\.google\.android\.gm(?:\.lite)?$|outlook|\bemail\b|\.mail\b|yahoo\.mobile|protonmail/i.test(pkg)

const GREETING = /\bdear\s+[a-z]+|\bgreetings\b|\bwe\s+(?:wish|would\s+like)\s+to\s+inform\b|\bthis\s+is\s+to\s+inform\b/i
/** Where the alert ends and the standing advice begins ("If you did not authorise this… SMS BLOCK UPI", "Never share your OTP"). */
const FOOTER = /\b(?:if\s+(?:you\s+(?:did|have|do)\s+not|not\s+(?:you|done|u)\b|this\s+(?:was|is)\s+not)|not\s+you\s*\?|never\s+share|(?:do\s+not|don['’]t)\s+share|please\s+do\s+not|for\s+(?:any\s+)?(?:queries|assistance|more\s+details)|(?:warm\s+)?regards\b)[\s\S]*$/i
const ALERT = /\b(?:debited|credited|spent|withdrawn|deposited|used\s+for|payment\s+of|debit|amount\s+(?:debited|credited))\b/i

/** The alert itself on one line, without the mail app's header ("to me", "Inbox") and the footer. */
const bodyOf = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.slice(Math.max(0, flat.search(GREETING))).replace(FOOTER, '').trim()
}

/** A bank's alert e-mail: it greets you and carries an account or reference like any real alert. One that arrives by itself must also name a bank; one you share need not (the screenshot may be cropped). */
export function looksLikeBankEmail(text: string, shared = false) {
  const body = bodyOf(text)
  return GREETING.test(text) && (shared || !!detectBank(text)) && ALERT.test(body) && hasTxnEvidence(body)
}

export function parseBankEmail(text: string, shared = false): NewTransaction | null {
  if (!looksLikeBankEmail(text, shared)) return null
  // "23Dec26" is a date with its spaces missing
  const body = bodyOf(text).replace(/\b(\d{1,2})([A-Z][a-z]{2})(\d{2,4})\b/g, '$1 $2 $3')
  const tx = parseBankSms(body)
  if (!tx) return null
  const when = parseDate(body)
  return {
    ...tx,
    timestamp: when?.ts ?? tx.timestamp,
    ...(when?.hasTime ? {} : { timeUnknown: true }),
    bank: tx.bank ?? ownBank(text) ?? detectBank(text) ?? undefined,
    paymentMethodId: tx.paymentMethodId ?? detectAccount(text) ?? undefined,
    seenIn: ['email'],
  }
}
