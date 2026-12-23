import { afterEach, expect, it, vi } from 'vitest'
import { read, write, KEYS } from '../core/storage'
import { addTransaction } from '../core/data'
import { applySorting, suggestCategories, unsortedPayees } from './aiSort'
import type { Transaction } from '../core/types'

const tx = (id: string, paymentReceiver: string, paymentAmount: number, paymentCategory = 'Others', paymentType = 'DEBIT') => ({ id, paymentReceiver, paymentAmount, paymentCategory, paymentType, paymentSource: 'BANK', timestamp: Date.now() }) as Transaction
afterEach(() => { vi.unstubAllGlobals(); write(KEYS.aiConsent, false); write(KEYS.familyMembers, []) })

it('sorts only what is in Others, only into real spending categories, and only when approved', async () => {
  write(KEYS.familyMembers, [{ id: 'f', name: 'Example Parent' }])
  const all = [tx('1', 'Example Dhaba', 200), tx('2', 'Example Dhaba', 300), tx('3', 'Example Metro', 60), tx('4', 'Example Person', 900), tx('5', 'UPI', 50), tx('6', 'Example Parent', 70), tx('7', 'Example Dhaba', 100, 'Snacks'), tx('8', 'Example Dhaba', 10, 'Others', 'CREDIT')]
  write(KEYS.transactions, all)
  const payees = unsortedPayees(all)
  expect(payees.map((p) => [p.name, p.times, p.total])).toEqual([['Example Person', 1, 900], ['Example Dhaba', 2, 500], ['Example Metro', 1, 60]])

  write(KEYS.aiConsent, true); write(KEYS.aiProvider, 'gemini'); write(KEYS.geminiKey, 'k')
  const answer = { payees: [{ n: 0, category: 'Self transfer' }, { n: 1, category: 'Food' }, { n: 1, category: 'Travel' }, { n: 2, category: 'Not a category' }, { n: 99, category: 'Food' }, null] }
  const f = vi.fn(async (_u: string, _i: RequestInit) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] })))
  vi.stubGlobal('fetch', f)
  const ideas = await suggestCategories(payees)
  expect(ideas).toEqual([{ name: 'Example Dhaba', times: 2, total: 500, category: 'Food' }])
  expect(String(f.mock.calls[0][1].body)).not.toContain('Example Parent')
  expect(read<Transaction[]>(KEYS.transactions, [])).toEqual(all) // a suggestion changes nothing

  expect(applySorting(ideas)).toBe(2)
  expect(read<Transaction[]>(KEYS.transactions, []).map((t) => t.paymentCategory)).toEqual(['Food', 'Food', 'Others', 'Others', 'Others', 'Others', 'Snacks', 'Others'])
  // and the next payment to that payee is filed the same way
  addTransaction({ paymentReceiver: 'Example Dhaba', paymentAmount: 77, paymentCategory: 'Others', paymentType: 'DEBIT', paymentSource: 'BANK' })
  expect(read<Transaction[]>(KEYS.transactions, []).find((t) => t.paymentAmount === 77)?.paymentCategory).toBe('Food')
  write(KEYS.categoryRules, [])
})
