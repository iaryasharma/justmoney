import { describe, it, expect, beforeEach } from 'vitest'
import { write, read, KEYS } from '../core/storage'
import { processCaptured } from './autocapture'
import { matchShared } from './capture'
import { completionPatch } from './samePayment'
import { addTransactionsBulk, updateTransaction } from '../core/data'
import { parseScreenshot, type OcrResult } from './screenshot'
import type { CapturedNotification, Transaction } from '../core/types'

const ocr = (rows: [string, number?][]): OcrResult => {
  const lines = rows.map(([text, height], i) => ({ text, top: i * 60, left: 20, height: height ?? 30 }))
  return { text: lines.map((l) => l.text).join('\n'), lines }
}
const T0 = new Date('2026-12-03T16:10:00').getTime()
let id = 0
const cn = (pkg: string, text: string, ts: number, title = ''): CapturedNotification => ({ id: ++id, pkg, title, text, ts })
const all = () => read<Transaction[]>(KEYS.transactions, [])
const GP = 'com.google.android.apps.nbu.paisa.user'
const SMS = 'Rs.250.00 debited from a/c XX1234 on 03-12-26 to VPA rahul@okaxis (UPI Ref No 634512987654). Avl bal Rs.5,000'
const receipt = (rows: [string, number?][]) => { const p = parseScreenshot(ocr(rows)).tx!; return { ...p, timestamp: p.timestamp ?? Date.now() } }

describe("each app's own receipt layout", () => {
  const layouts: [string, [string, number?][], Record<string, unknown>][] = [
    ['PhonePe', [['Payment successful', 40], ['₹250', 120], ['Paid to'], ['RAHUL SHARMA'], ['Transaction ID'], ['T2612031610123456'], ['UTR No: 634512987654'], ['Debited from HDFC Bank XXXX1234'], ['03 Dec 2026, 04:10 PM']], { paymentApp: 'PhonePe', bank: 'HDFC', ref: '634512987654' }],
    ['BHIM', [['Transaction Successful', 40], ['₹ 250.00', 120], ['Paid to RAHUL SHARMA'], ['rahul@okaxis'], ['Transaction Id: 634512987654'], ['03/12/2026 16:10']], { ref: '634512987654' }],
    ['Amazon Pay', [['Payment successful', 40], ['₹250.00', 120], ['Paid to Rahul Sharma'], ['Order ID: 404-1234567-7654321'], ['Amazon Pay UPI'], ['HDFC Bank ****1234']], { paymentApp: 'Amazon Pay', bank: 'HDFC' }],
    ['CRED', [['payment successful', 40], ['₹250', 120], ['paid to Rahul Sharma'], ['via UPI'], ['bank ref 634512987654'], ['CRED']], { paymentApp: 'CRED', ref: '634512987654' }],
    ['Navi', [['Sent ₹250', 120], ['to Rahul Sharma'], ['Success'], ['UPI Ref 634512987654'], ['Navi UPI']], { paymentApp: 'Navi', ref: '634512987654' }],
    ['super.money', [['₹250 sent', 120], ['to Rahul Sharma'], ['Transaction successful'], ['Ref: 634512987654'], ['super.money']], { paymentApp: 'super.money' }],
    ['WhatsApp', [['You sent ₹250'], ['to Rahul Sharma'], ['Payment successful'], ['Transaction ID 634512987654'], ['WhatsApp']], { paymentApp: 'WhatsApp Pay' }],
    ['PayZapp', [['Payment Successful', 40], ['Rs. 250.00', 120], ['Paid to RAHUL SHARMA'], ['Ref No: 634512987654'], ['HDFC Bank PayZapp']], { paymentApp: 'Bank app', bank: 'HDFC' }],
    ['YONO', [['Transaction Successful', 40], ['INR 250.00', 120], ['Paid to Rahul Sharma'], ['From A/c XXXXXXX4567'], ['Ref No 634512987654'], ['SBI YONO']], { paymentApp: 'Bank app', bank: 'SBI' }],
  ]
  for (const [app, rows, want] of layouts) {
    it(`${app}: amount, payee, direction, ${Object.keys(want).join(', ') || 'reference'}`, () => {
      expect(parseScreenshot(ocr(rows)).tx).toMatchObject({ paymentType: 'DEBIT', paymentAmount: 250, paymentReceiver: 'Rahul Sharma', ...want })
    })
  }
  it('a Swiggy order summary is the grand total, with the app it was paid in', () => {
    expect(parseScreenshot(ocr([['Swiggy', 40], ['Order #123456'], ['Item Total ₹220'], ['Delivery Partner Fee ₹30'], ['Taxes and Charges ₹20'], ['Grand Total ₹250', 40], ['Paid via PhonePe']])).tx)
      .toMatchObject({ paymentAmount: 250, paymentReceiver: 'Swiggy', paymentApp: 'PhonePe' })
  })
})

describe('one payment, one entry', () => {
  beforeEach(() => { write(KEYS.transactions, []); write(KEYS.paymentMethods, []); write(KEYS.people, []); write(KEYS.captureLog, []) })

  it('UPI app notification and the bank SMS merge, even when the bank only knows "rahul@okaxis"', () => {
    processCaptured([cn(GP, 'You paid ₹250 to Rahul Sharma', T0, 'Google Pay'), cn('sms:HDFCBK', SMS, T0 + 20000)])
    expect(all()).toHaveLength(1)
    expect(all()[0]).toMatchObject({ paymentReceiver: 'Rahul Sharma', paymentApp: 'Google Pay', bank: 'HDFC', ref: '634512987654' })
  })
  it('the SMS first, then the app: the fuller name wins', () => {
    processCaptured([cn('sms:HDFCBK', SMS, T0)])
    processCaptured([cn(GP, 'You paid ₹250 to Rahul Sharma', T0 + 30000, 'Google Pay')])
    expect(all()).toHaveLength(1)
    expect(all()[0]).toMatchObject({ paymentReceiver: 'Rahul Sharma', paymentApp: 'Google Pay' })
  })
  it('an app that posts its notification twice is one payment', () => {
    processCaptured([cn(GP, 'You paid ₹250 to Rahul Sharma', T0, 'Google Pay'), cn(GP, 'You paid ₹250 to Rahul Sharma', T0 + 3000, 'Google Pay')])
    expect(all()).toHaveLength(1)
  })
  it('two real payments of the same amount to the same shop, ten minutes apart, stay two', () => {
    processCaptured([cn(GP, 'You paid ₹20 to Chai Point', T0, 'Google Pay'), cn(GP, 'You paid ₹20 to Chai Point', T0 + 600000, 'Google Pay')])
    expect(all()).toHaveLength(2)
  })
  it('money received: the app and the bank credit are one entry', () => {
    processCaptured([cn('com.phonepe.app', '₹2,000 received from Amit Verma', T0, 'Received'),
      cn('sms:HDFCBK', 'Rs.2000.00 credited to a/c XX1234 on 03-12-26 by UPI/Amit Verma/634512987999. Avl bal Rs.10,000', T0 + 60000)])
    expect(all()).toHaveLength(1)
    expect(all()[0]).toMatchObject({ paymentType: 'CREDIT', paymentReceiver: 'Amit Verma', paymentApp: 'PhonePe', bank: 'HDFC' })
  })
  it('the same receipt shared twice, with no date and no reference, is added once', () => {
    const rows: [string, number?][] = [['Paid successfully', 40], ['₹300', 120], ['Paid to Chai Point'], ['Paytm']]
    for (const gap of [0, 90000]) {
      const row = { ...receipt(rows), timestamp: Date.now() + gap, seenIn: ['screen' as const] }
      if (!matchShared(row)) addTransactionsBulk([row])
    }
    expect(all()).toHaveLength(1)
  })
})

describe('a shared receipt completes the entry autocapture already saved', () => {
  beforeEach(() => { write(KEYS.transactions, []); write(KEYS.paymentMethods, []); write(KEYS.people, []); write(KEYS.captureLog, []) })

  it('the bank SMS had no payee name and no app: the receipt adds the name, the app, the category and keeps the reference', () => {
    processCaptured([cn('sms:HDFCBK', 'Rs.250.00 debited from a/c XX1234 on 03-12-26. UPI Ref 634512987654. Avl bal Rs.5,000', T0)])
    expect(all()[0]).toMatchObject({ paymentReceiver: 'Bank debit', paymentCategory: 'Others' })
    expect(matchShared(receipt([['Payment successful', 40], ['₹250', 120], ['Paid to'], ['SWIGGY'], ['Transaction ID'], ['T2612031610123456'], ['UTR No: 634512987654'], ['03 Dec 2026, 04:10 PM']]))).not.toBeNull()
    expect(all()).toHaveLength(1)
    expect(all()[0]).toMatchObject({ paymentReceiver: 'Swiggy', paymentApp: 'PhonePe', ref: '634512987654', paymentCategory: 'Food' })
    expect(all()[0].seenIn).toEqual(['bank', 'screen'])
  })
  it('a receipt a day later finds the entry by the bank reference', () => {
    processCaptured([cn('sms:HDFCBK', SMS, T0)])
    expect(matchShared(receipt([['Payment Successful', 40], ['₹250', 120], ['Paid to Rahul Sharma'], ['UPI Ref: 634512987654'], ['4 Dec 2026, 9:00 am']]))).not.toBeNull()
    expect(all()).toHaveLength(1)
  })
  it('a date-only entry takes the exact time from the receipt', () => {
    processCaptured([cn('sms:UCOBNK', 'A/c XX6469 debited Rs.250.00 on 03-12-26 trf to RAHUL SHARMA Refno 634512987654', T0 + 24 * 3600000)])
    expect(all()[0].timeUnknown).toBe(true)
    expect(matchShared(receipt([['Paid successfully', 40], ['₹250', 120], ['Paid to Rahul Sharma'], ['UPI Ref No: 634512987654'], ['04:10 PM, 3 Dec 2026']]))).not.toBeNull()
    expect(all()).toHaveLength(1)
    expect(all()[0].timeUnknown).toBeFalsy()
    expect(new Date(all()[0].timestamp).getHours()).toBe(16)
  })
  it('what the user already fixed is never overwritten', () => {
    processCaptured([cn('sms:HDFCBK', SMS, T0)])
    updateTransaction(all()[0].id, { paymentCategory: 'Rent', reviewed: true })
    matchShared(receipt([['Completed', 40], ['₹250', 120], ['To Rahul Sharma'], ['3 Dec 2026, 4:10 pm'], ['Google Pay']]))
    expect(all()).toHaveLength(1)
    expect(all()[0]).toMatchObject({ paymentReceiver: 'Rahul', paymentCategory: 'Rent', paymentApp: 'Google Pay' })
  })
  it('completionPatch only fills gaps: a complete entry gets nothing', () => {
    processCaptured([cn(GP, 'You paid ₹250 to Rahul Sharma', T0, 'Google Pay'), cn('sms:HDFCBK', SMS, T0 + 20000)])
    expect(completionPatch(all()[0], { ...all()[0] }, 'bank')).toEqual({})
  })
})
