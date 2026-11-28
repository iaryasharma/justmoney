import { describe, it, expect } from 'vitest'
import { splitAmountEvenly, splitByWeights, computeSplits, simplifyDebts, calculateProjectBalances, friendBalances } from './split'
import type { SplitPerson, SplitProject, SplitTxn, SplitRow } from './split'

const sum = (a: number[]) => Math.round(a.reduce((x, y) => x + y, 0) * 100) / 100

describe('split maths', () => {
  it('divides to the paisa without losing money', () => {
    expect(sum(splitAmountEvenly(100, 3))).toBe(100)
    expect(sum(splitByWeights(100, [1, 1, 1]))).toBe(100)
    expect(sum(splitByWeights(99.99, [3, 2, 7]))).toBe(99.99)
  })
  it('checks exact and percent inputs', () => {
    expect('error' in computeSplits(100, 'EXACT', ['a', 'b'], { a: 40, b: 50 })).toBe(true)
    expect('error' in computeSplits(100, 'PERCENT', ['a', 'b'], { a: 40, b: 50 })).toBe(true)
    expect('splits' in computeSplits(100, 'PERCENT', ['a', 'b'], { a: 40, b: 60 })).toBe(true)
  })
  it('settles a group in few payments and leaves nobody owing', () => {
    const net = new Map([['a', -30], ['b', -20], ['c', 50]])
    const t = simplifyDebts(net)
    expect(t).toHaveLength(2)
    expect(sum(t.map((x) => x.amount))).toBe(50)
  })
})

describe('balances', () => {
  const project: SplitProject = { id: 'p', name: 'Trip', createdAt: 0 }
  const person = (id: string, isCurrentUser = false): SplitPerson => ({ id, name: id, projectId: 'p', isCurrentUser, createdAt: 0 })
  const people = [person('me', true), person('a'), person('b')]
  const txn: SplitTxn = { id: 't', amount: 90, description: 'x', date: 0, projectId: 'p', payerId: 'me', transactionType: 'DEBIT', createdAt: 0 }
  const rows: SplitRow[] = ['me', 'a', 'b'].map((personId) => ({ id: personId, transactionId: 't', personId, splitAmount: 30, createdAt: 0 }))

  it('shows what each friend owes you, and a settlement clears it', () => {
    const net = calculateProjectBalances('p', people, [txn], rows)
    expect(net.get('me')).toBe(60)
    expect(friendBalances([project], people, [txn], rows).map((f) => [f.person.id, f.amount, f.direction])).toEqual([['a', 30, 'owes-you'], ['b', 30, 'owes-you']])
    const pay: SplitTxn = { ...txn, id: 's', amount: 30, payerId: 'a', transactionType: 'SETTLEMENT' }
    const payRow: SplitRow = { id: 's', transactionId: 's', personId: 'me', splitAmount: 30, createdAt: 0 }
    const after = friendBalances([project], people, [txn, pay], [...rows, payRow])
    expect(after.find((f) => f.person.id === 'a')?.direction).toBe('settled')
  })
})
