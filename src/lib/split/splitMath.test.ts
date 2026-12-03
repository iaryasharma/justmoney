import { describe, it, expect } from 'vitest'
import { splitByWeights, splitAmountEvenly } from './split'

describe('split arithmetic never loses or invents paise', () => {
  it('all-zero weights give zeros, not NaN', () => { expect(splitByWeights(100, [0, 0])).toEqual([0, 0]) })
  it('an odd total is shared to the paisa', () => {
    expect(splitAmountEvenly(100, 3).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 2)
    expect(splitByWeights(100, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 2)
  })
})
