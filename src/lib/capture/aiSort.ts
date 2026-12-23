// Sorting what is left in "Others" with the cloud AI: only payee names and a usual amount are sent, and the user approves each change.
import { getCategories, updateTransaction } from '../core/data'
import { read, KEYS } from '../core/storage'
import { isTransferCategory } from '../accounts/accounts'
import { FAMILY, getFamily } from '../core/money'
import { standsForAnyone } from '../payees/payeeGuess'
import { learnRule } from './rules'
import { callAI } from './ai'
import type { Transaction } from '../core/types'

export interface UnsortedPayee { name: string; times: number; total: number }
export interface SortIdea extends UnsortedPayee { category: string }

const unsorted = (t: Transaction) => t.paymentType === 'DEBIT' && t.paymentCategory === 'Others' && !t.business

/** Payees with payments in "Others", most money first. Names that many payees share ("UPI", a bank) say nothing, and family is never sent. */
export function unsortedPayees(all: Transaction[]): UnsortedPayee[] {
  const family = new Set(getFamily().map((f) => f.name.toLowerCase()))
  const m = new Map<string, UnsortedPayee>()
  for (const t of all) {
    const name = t.paymentReceiver.trim()
    if (!unsorted(t) || !name || standsForAnyone(name) || family.has(name.toLowerCase())) continue
    const p = m.get(name) ?? { name, times: 0, total: 0 }
    p.times++; p.total += t.paymentAmount
    m.set(name, p)
  }
  return [...m.values()].sort((a, b) => b.total - a.total)
}

export async function suggestCategories(payees: UnsortedPayee[]): Promise<SortIdea[]> {
  // never "Others" (that is where they are), and never a category that would take a payment out of spending
  const cats = getCategories().filter((c) => c !== 'Others' && c !== FAMILY && !isTransferCategory(c))
  const sent = payees.slice(0, 80)
  const r = await callAI<{ payees?: { n?: unknown; category?: unknown }[] }>([{
    text: `Sort these payees from an Indian money tracker into spending categories, by what the name says the business sells. "usual" is a usual amount in rupees and only a weak hint.
Categories: ${JSON.stringify(cats)}
Payees: ${JSON.stringify(sent.map((p, n) => ({ n, name: p.name, usual: Math.round(p.total / p.times) })))}

Many are people's names: use null for a person, and whenever the name does not clearly say what was bought. A wrong guess is worse than null.
Respond with JSON {"payees": [{"n": number, "category": string|null}]}.`,
  }], 60000)
  const seen = new Set<number>()
  return (Array.isArray(r.payees) ? r.payees : []).flatMap((x) => {
    const n = Number(x?.n), p = sent[n]
    if (!p || seen.has(n) || typeof x.category !== 'string' || !cats.includes(x.category)) return []
    seen.add(n)
    return [{ ...p, category: x.category }]
  }).sort((a, b) => b.total - a.total)
}

/** Files the approved payees' payments that are still in "Others", and saves a rule so new ones follow. Returns how many moved. */
export function applySorting(ideas: SortIdea[]): number {
  const to = new Map(ideas.map((i) => [i.name, i.category]))
  const rows = read<Transaction[]>(KEYS.transactions, []).filter((t) => unsorted(t) && to.has(t.paymentReceiver.trim()))
  for (const t of rows) updateTransaction(t.id, { paymentCategory: to.get(t.paymentReceiver.trim())!, reviewed: true })
  // a rule matches anywhere in a name, so a very short one would catch other payees
  for (const [name, category] of to) if (name.length >= 4) learnRule(name, category, 'DEBIT')
  return rows.length
}
