import { beforeEach, describe, expect, it } from 'vitest'
import { write, KEYS } from '../core/storage'
import { monthOutlook, outlookData, outlookText } from './outlook'
import { ask, isOpenQuestion } from '../capture/ask'
import type { Transaction } from '../core/types'

const now = new Date(2026, 11, 16, 12)
let n = 0
const tx = (m: number, d: number, amount: number, cat = 'Food', more: Partial<Transaction> = {}) => ({ id: `t${n++}`, paymentAmount: amount, paymentType: 'DEBIT', paymentReceiver: 'Example Cafe', paymentCategory: cat, paymentSource: 'BANK', timestamp: new Date(2026, m, d, 12).getTime(), ...more }) as Transaction

describe('where the month is heading', () => {
  beforeEach(() => { for (const k of [KEYS.commitments, KEYS.user, KEYS.transactions]) write(k, k === KEYS.user ? null : []) })

  it('blends this month’s pace with the usual one, and averages the next month', () => {
    const all = [tx(8, 1, 3000), tx(9, 5, 3100), tx(10, 5, 3100), tx(11, 4, 3200)]
    const o = monthOutlook(all, 2026, 11, now)
    expect(o.usual).toBe(3067)
    expect(o.projected).toBe(Math.round(3200 + 15 * ((16 / 31) * 200 + (15 / 31) * (9200 / 3 / 31))))
    expect(o.next).toBe(Math.round((9200 + o.projected) / 4))
    expect(o.cats.reduce((a, c) => a + c.amount, 0)).toBeCloseTo(o.next, -1)
  })
  it('leaves out loans, self transfers, splits, family and income', () => {
    const all = [tx(11, 2, 100), tx(11, 3, 9000, 'Loan'), tx(11, 3, 9000, 'Self transfer'), tx(11, 3, 9000, 'Split'), tx(11, 3, 9000, 'Family'), tx(11, 3, 9000, 'Salary', { paymentType: 'CREDIT' })]
    const o = monthOutlook(all, 2026, 11, now)
    expect(o.spent).toBe(100)
    expect(o.cats.map((c) => c.cat)).toEqual(['Food'])
    expect(outlookData(all, o, 2026, 11).topPlaces).toEqual([{ name: 'Example Cafe', times: 1, total: 100 }])
  })
  it('does not count the half month the records began in as a usual month', () => {
    expect(monthOutlook([tx(10, 20, 500), tx(11, 2, 900)], 2026, 11, now).usual).toBeNull()
    expect(monthOutlook([tx(10, 3, 500), tx(11, 2, 900)], 2026, 11, now).usual).toBe(500)
  })
  it('a month that is over is not projected', () => {
    const o = monthOutlook([tx(9, 1, 1000), tx(10, 5, 2000)], 2026, 10, now)
    expect([o.projected, o.isCurrent, o.nextLabel]).toEqual([2000, false, 'Dec 2026'])
  })
  it('an empty app gives zeros, not NaN', () => {
    const o = monthOutlook([], 2026, 11, now)
    expect([o.spent, o.projected, o.next]).toEqual([0, 0, 0])
    expect(outlookText(o)).not.toMatch(/NaN|Infinity/)
  })
  it('tells a question for advice from a question for a total', async () => {
    for (const q of ['How can I spend less next month?', 'Why did I spend so much?', 'Compare this month with last month', 'What will I spend next month?', 'any tips', 'Am I on track?', 'If I stop shopping, what will January cost?']) expect(isOpenQuestion(q), q).toBe(true)
    for (const q of ['How much did I spend this month?', 'Can I afford ₹30,000 next month?', 'Who owes me money?', 'Food spend last month', 'How much did I send Mom this year?']) expect(isOpenQuestion(q), q).toBe(false)
    write(KEYS.transactions, [{ ...tx(0, 1, 700), timestamp: Date.now() }])
    const a = await ask('How can I spend less next month?')
    expect(a.source).toBe('on-device')
    expect(a.text).toMatch(/will likely cost about/)
  })
})
