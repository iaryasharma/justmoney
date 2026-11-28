import { describe, it, expect } from 'vitest'
import { buildTripReceipt, encodeReceipt } from './splitReceipt'
import type { SplitPerson, SplitProject, SplitRow, SplitTxn } from './split'

const project: SplitProject = { id: 'p', name: 'Goa trip', createdAt: 0 }
const person = (id: string, isCurrentUser = false): SplitPerson => ({ id, name: id, projectId: 'p', isCurrentUser, createdAt: 0 })
const people = [person('me', true), person('a'), person('c')]
const txn = (id: string, amount: number, payerId: string, date: number): SplitTxn => ({ id, amount, description: id, date, projectId: 'p', payerId, transactionType: 'DEBIT', createdAt: 0 })
const row = (transactionId: string, personId: string, splitAmount: number): SplitRow => ({ id: transactionId + personId, transactionId, personId, splitAmount, createdAt: 0 })

describe('trip receipt', () => {
  // A lent me 500, I lent C 200: me pays A 300, C pays A 200
  const r = buildTripReceipt(project, people, [txn('t2', 200, 'me', 2), { ...txn('t1', 500, 'a', 1), category: 'Food' }], [row('t1', 'me', 500), row('t2', 'c', 200)])!
  it('lists expenses oldest first and the payments that settle the group', () => {
    expect(r.e.map((e) => e[1])).toEqual(['t1', 't2'])
    expect(r.e[0][6]).toBe('Food')
    expect(r.s.map(([f, t, a]) => [r.m[f], r.m[t], a]).sort()).toEqual([['c', 'a', 200], ['me', 'a', 300]])
  })
  it('round-trips through URL-safe deflated text, including non-Latin names', async () => {
    const text = (await encodeReceipt({ ...r, n: 'गोवा trip' }))!
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/)
    const b64 = text.replace(/-/g, '+').replace(/_/g, '/')
    const bin = Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0))
    const json = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()
    expect(JSON.parse(json).n).toBe('गोवा trip')
  })
  it('packs a 100-expense trip into a link that fits', async () => {
    const many = { ...r, e: Array.from({ length: 100 }, (_, i): (typeof r.e)[number] => [1700000000000 + i * 3600000, `Dinner ${i}`, 100 + i, i % 3, [[0, 50], [1, 50 + i]], 0, 'Food']) }
    expect((await encodeReceipt(many))!.length).toBeLessThan(8000)
  })
  it('leaves a receipt out when it is too long for a link', async () => {
    const big = { ...r, e: Array.from({ length: 3000 }, (_, i): (typeof r.e)[number] => [i * 7919, `Item ${i * 31337}`, i * 13, i % 3, [[0, i], [1, i * 3]], 0]) }
    expect(await encodeReceipt(big)).toBeUndefined()
    expect(buildTripReceipt(project, people, [], [])).toBeNull()
  })
})
