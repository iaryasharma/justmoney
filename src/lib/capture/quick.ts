// Several payments in one line: "tea 20, auto 100 and lunch 250" becomes three entries.
import { localParseTransaction } from './ai'
import type { NewTransaction } from '../core/types'

const AMOUNT_WORD = /^₹?\d[\d,]*(?:\.\d+)?(?:k|l|lac|lakh|cr)?$/i
// words that make a number a quantity, a date or part of one sentence ("2 people", "to", "yesterday"), never the start of another payment
const GLUE = /^(?:to|from|for|on|at|via|using|with|per|each|x|people|persons?|pax|kg|km|days?|hrs?|hours?|mins?|pcs|items?|tickets?|rs\.?|inr|paid|got|received|sent|yesterday|today|ago|#\S*)$/i

/** "20 chai 30 samosa" or "chai 20 samosa 30": no comma, but each amount belongs to its own short piece. Null when it reads as one payment. */
function splitByAmounts(text: string): string[] | null {
  const t = text.trim().split(/\s+/)
  const at = t.flatMap((w, i) => (AMOUNT_WORD.test(w) ? [i] : []))
  if (at.length < 2) return null
  let segs: string[][]
  if (AMOUNT_WORD.test(t[0])) segs = at.map((i, k) => t.slice(i, at[k + 1] ?? t.length)) // each amount starts a piece
  else if (AMOUNT_WORD.test(t[t.length - 1])) segs = at.map((i, k) => t.slice(k ? at[k - 1] + 1 : 0, i + 1)) // each amount ends a piece
  else return null
  return segs.some((s) => s.length < 2 || s.length > 4 || s.some((w) => GLUE.test(w))) ? null : segs.map((s) => s.join(' '))
}

/** Splits a typed line into pieces that each carry their own amount. Returns one piece when it is a single payment. */
export function splitEntries(text: string): string[] {
  const pieces = text.split(/\n|;|,(?!\d{3}\b)|\s+(?:and|&|\+)\s+/i).map((p) => p.trim()).filter(Boolean)
  const withAmount = pieces.filter((p) => /\d/.test(p))
  // every piece needs a number, or this is one sentence with a comma in it
  if (pieces.length > 1 && withAmount.length === pieces.length) return pieces
  return splitByAmounts(text) ?? [text.trim()]
}

/** The payments in a typed line, when it holds more than one and each can be read without the cloud AI. */
export function parseMany(text: string): NewTransaction[] | null {
  const pieces = splitEntries(text)
  if (pieces.length < 2) return null
  const rows = pieces.map((p) => localParseTransaction(p))
  return rows.every((r): r is NewTransaction => !!r) ? rows : null
}
