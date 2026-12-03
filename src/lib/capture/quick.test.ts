import { describe, it, expect } from 'vitest'
import { splitEntries } from './quick'

describe('several payments in one line', () => {
  it('splits on commas and "and" as before', () => { expect(splitEntries('tea 20, auto 100 and lunch 250')).toEqual(['tea 20', 'auto 100', 'lunch 250']) })
  it('splits with no separator when each amount has its own words', () => {
    expect(splitEntries('20 chai 30 samosa')).toEqual(['20 chai', '30 samosa'])
    expect(splitEntries('chai 20 samosa 30')).toEqual(['chai 20', 'samosa 30'])
  })
  it('keeps one payment whole when a second number is a quantity or a date', () => {
    for (const t of ['450 swiggy dinner 2 people', 'rent 15000 on 1st', '2 tickets 500', 'paid 450 to rahul 2 days ago', '450 swiggy dinner']) expect(splitEntries(t)).toEqual([t])
  })
})
