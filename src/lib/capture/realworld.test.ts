import { describe, it, expect, beforeEach } from 'vitest'
import { write, KEYS } from '../core/storage'
import { parsePaymentNotification } from './autocapture'
import { parseScreenshot, type OcrResult } from './screenshot'

const note = (pkg: string, text: string, title = '') => parsePaymentNotification({ pkg, title, text, ts: Date.now() })
const ocr = (rows: [string, number?][]): OcrResult => {
  const lines = rows.map(([text, height], i) => ({ text, top: i * 60, left: 20, height: height ?? 30 }))
  return { text: lines.map((l) => l.text).join('\n'), lines }
}

describe('real-world alerts: amount, direction, who, bank, app', () => {
  beforeEach(() => { write(KEYS.transactions, []); write(KEYS.paymentMethods, []); write(KEYS.people, []) })

  it('Paytm: "received from <name> in your <bank> a/c" keeps only the name', () => {
    expect(note('net.one97.paytm', '₹1,500 received from Rohan Das in your Kotak Bank a/c', 'Money Received'))
      .toMatchObject({ paymentType: 'CREDIT', paymentAmount: 1500, paymentReceiver: 'Rohan Das', paymentApp: 'Paytm', bank: 'Kotak' })
  })
  it('BHIM: a debit to a UPI id with no account digits is still read', () => {
    expect(note('in.org.npci.upiapp', 'Rs 90.00 debited from your a/c to ramesh@okaxis', 'BHIM'))
      .toMatchObject({ paymentType: 'DEBIT', paymentAmount: 90, paymentReceiver: 'Ramesh', paymentApp: 'BHIM' })
  })
  it('Axis SMS: payee and reference from the slash format', () => {
    expect(note('sms:AXISBK', 'INR 750.00 debited A/c no. XX5555 03-12-26, 14:22:10 UPI/P2M/634512987001/Dominos Pizza. Not you? Call 18001036'))
      .toMatchObject({ paymentType: 'DEBIT', paymentAmount: 750, paymentReceiver: 'Dominos Pizza', ref: '634512987001' })
    expect(note('sms:AXISBK', 'INR 1200.00 credited to A/c no. XX5555 03-12-26 UPI/P2A/634512987002/Neha Singh/Axis Bank'))
      .toMatchObject({ paymentType: 'CREDIT', paymentAmount: 1200, paymentReceiver: 'Neha Singh', ref: '634512987002', bank: 'Axis' })
  })
  it('HDFC SMS: credit "by UPI/<name>/<ref>"', () => {
    expect(note('sms:HDFCBK', 'Rs.5000.00 credited to a/c XX1234 on 03-12-26 by UPI/Rahul Kumar/634512987655. Avl bal Rs.10,000'))
      .toMatchObject({ paymentType: 'CREDIT', paymentAmount: 5000, paymentReceiver: 'Rahul Kumar', ref: '634512987655', bank: 'HDFC' })
  })
  it('the bank is named when the message says it, even with no saved account', () => {
    expect(note('com.phonepe.app', 'Paid to Zomato from your HDFC Bank account', 'Sent ₹300')).toMatchObject({ paymentAmount: 300, paymentApp: 'PhonePe', bank: 'HDFC' })
  })
  it('an advert with an e-mail address is still not a payment', () => {
    expect(note('sms:VM-OFFERS', 'Rs 500 credited as cashback offer! Write to help@shop.com to claim')).toBeNull()
  })

  it('GPay "Received" screen: money in from the payer, not out to you', () => {
    const p = parseScreenshot(ocr([['Received', 40], ['₹500', 120], ['From Priya Nair'], ['priya@okhdfcbank'], ['Completed'], ['3 Dec 2026, 4:10 pm'],
      ['To: TEST USER (HDFC Bank 1234)'], ['UPI transaction ID'], ['634512987100']]))
    expect(p.tx).toMatchObject({ paymentType: 'CREDIT', paymentAmount: 500, paymentReceiver: 'Priya Nair', ref: '634512987100', bank: 'HDFC' })
  })
  it('PhonePe "Payment Received" screen', () => {
    const p = parseScreenshot(ocr([['Payment Received', 40], ['₹2,000', 120], ['Received from'], ['AMIT VERMA'], ['Credited to'], ['HDFC Bank - 1234'], ['UTR: 634512987101'], ['03 Dec 2026, 04:10 PM']]))
    expect(p.tx).toMatchObject({ paymentType: 'CREDIT', paymentAmount: 2000, paymentReceiver: 'Amit Verma', bank: 'HDFC' })
  })
  it('a food-order receipt is not read as money received', () => {
    const p = parseScreenshot(ocr([['zomato', 40], ['Order received'], ['Item total ₹420'], ['Grand Total ₹471', 40], ['Paid via UPI']]))
    expect(p.tx).toMatchObject({ paymentType: 'DEBIT', paymentAmount: 471, paymentReceiver: 'Zomato' })
  })
})
