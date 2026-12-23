import { beforeEach, describe, expect, it } from 'vitest'
import { KEYS, read, write } from '../core/storage'
import type { Transaction } from '../core/types'
import { mergeIntoExisting, processCaptured } from './autocapture'
import { matchShared } from './capture'
import { describeUpdate } from './samePayment'
import { parseDate, parseScreenshot, type OcrResult } from './screenshot'

// Real layouts, positions as on the phone; every name, number and id is made up.
type Row = [text: string, top: number, left: number, height: number]
/** The text reader groups by block, not by row, so the lines arrive in no useful order. */
const page = (rows: Row[]): OcrResult => {
  const lines = rows.map(([text, top, left, height]) => ({ text, top, left, height })).sort((a, b) => a.left - b.left)
  return { text: lines.map((l) => l.text).join('\n'), lines }
}
/** Label on the left, values on the right, a few pixels apart. */
const bill = (rows: (string | string[])[]) => page(rows.flatMap((r, i): Row[] => typeof r === 'string' ? [[r, i * 50, 20, 26]] : r.map((v, k) => [v, i * 50 + (k ? 0 : 3), k ? 250 + k * 150 : 20, 26])))
const status: Row[] = [['11:49', 38, 60, 26], ['paytm', 44, 196, 14], ['38.63', 36, 616, 14], ['K/s', 52, 624, 14], ['87', 40, 828, 22]]
const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min).getTime()

const amazon = (amount: string) => page([
  ...status, ['amazon pay', 105, 340, 44], ['Transaction Details', 238, 30, 40], ['Paid successfully', 358, 132, 38], [amount, 434, 70, 54], ['Pay', 522, 68, 28],
  ['Paid to', 666, 68, 28], ['BK', 776, 100, 36], ['Burger King', 778, 212, 28], ['burgerking-1.abcd@kotakpay', 822, 212, 24],
  ['Paid from', 950, 68, 28], ['Amazon Pay UPI', 1046, 212, 28], ['UCO Bank ****1234', 1090, 258, 24], ['9000000000@yapl', 1136, 212, 24],
  ['UPI transaction ID', 1255, 68, 28], ['600000000001', 1255, 552, 28], ['Amazon reference ID', 1360, 68, 28], ['APYAP0000a0000', 1360, 512, 28], ['c000ae00e00aeac', 1408, 512, 28],
  ['Date and time', 1562, 68, 28], ['17 Dec 2026, 12:07 PM', 1562, 504, 28], ['Help & FAQs', 1678, 136, 30], ['Home', 1920, 68, 20], ['Account', 1920, 236, 20], ['Transactions', 1920, 576, 20], ['Rewards', 1920, 778, 20],
])
const superMoney = page([
  ['super.', 258, 326, 44], ['money', 312, 324, 50], ['Payment Received', 452, 228, 38], ['₹18', 530, 230, 84], ['December 9 at 11:24 AM', 644, 228, 36],
  ['To:', 796, 228, 34], ['xxxxxx1234@superyes', 870, 316, 38], ['UCO XXXXXXXXXX1234', 970, 316, 36], ['From: DEMO FRIEND', 1148, 228, 34], ['paytm', 1235, 242, 14], ['demofriend@ptyes', 1224, 316, 38],
  ['UPI reference ID: 600000000002', 1398, 376, 36], ['super.', 1490, 448, 18], ['money', 1506, 448, 18], ['UPI', 1490, 590, 30], ['YES BANK', 1498, 784, 24], ['Get assured cashback on UPI spends', 1742, 336, 36],
])
const bhim = page([
  ["BHIM - Bharat's Own Payments App", 84, 110, 28], ['Paid', 258, 326, 26], ['₹140.00', 322, 182, 66], ['Banking Name', 480, 77, 20], ['SWIGGY', 520, 77, 22],
  ['Transaction ID', 589, 77, 20], ['Date & Time', 589, 358, 20], ['600000000003', 628, 77, 22], ['2nd Nov 26,', 628, 358, 24], ['07:16 pm', 664, 358, 22],
  ['To UPI ID', 733, 77, 20], ['Remarks', 733, 358, 20], ['upiswiggy@icici', 773, 77, 24], ['NO REMARK', 773, 358, 22], ['Debited account', 842, 77, 20], ['Kotak Mahindra Bank', 882, 134, 24], ['XXXX1234', 912, 134, 22],
  ['Process details', 983, 77, 24], ['Payment initiated by DEMO USER', 1046, 147, 24], ['Payment transferred from DEMO', 1134, 147, 24], ["USER's account", 1170, 147, 24], ['Payment received by SWIGGY', 1257, 147, 24],
  ['Hide details', 1399, 230, 24], ['Split this', 1656, 53, 24], ['Tag to', 1656, 220, 24], ['Share', 1656, 382, 24], ['UPI Help', 1656, 522, 24], ['expense', 1692, 55, 24], ['family', 1692, 227, 24], ['screenshot', 1692, 352, 24], ['BHIM', 1842, 200, 28], ['POWERED BY', 1828, 382, 10],
])
const phonepe = page([
  ...status, ['Transaction Successful', 112, 174, 32], ['09:58 pm on 13 Dec 2026', 156, 174, 28], ['Received from', 270, 58, 32], ['Demo Payer', 362, 194, 34], ['₹740', 362, 772, 34], ['+91 ••••• •1234', 418, 194, 28],
  ['Banking Name', 534, 58, 28], [':', 534, 318, 24], ['Demo Payer', 534, 346, 28], ['Transfer Details', 656, 156, 30], ['PhonePe Transaction ID', 742, 58, 28], ['T2612130000000000000001', 794, 58, 28],
  ['Credited to', 870, 58, 28], ['paytm • demouser@ptyes', 926, 58, 38], ['₹740', 928, 776, 32], ['UTR: 600000000004', 998, 58, 30], ['View History', 1164, 240, 30], ['Share Receipt', 1164, 636, 30], ['Contact PhonePe Support', 1356, 194, 32],
])
const paytm = page([
  ...status, ['Money Received', 130, 126, 36], ['Share', 134, 668, 30], ['Help', 134, 800, 30], ['Amount', 312, 78, 28], ['7250', 382, 78, 62], ['Rupees Two Hundred Fifty Only', 486, 78, 30], ['Money Received', 588, 166, 30], ['Edit', 588, 512, 28],
  ['From', 776, 78, 28], ['Daddy', 836, 78, 44], ['Mr Example Kumar', 898, 78, 30], ['UPI ID: ******1234@ptyes', 1004, 78, 32], ['on', 1064, 78, 22], ['paytm', 1052, 136, 44], ['Pay', 1180, 106, 30], ['View History', 1180, 262, 30],
  ['To', 1364, 78, 28], ['Demo User', 1416, 78, 42], ['UPI ID: demouser@ptyes', 1498, 78, 32], ['UCO Bank - 1234', 1556, 78, 30], ['Received at 01:09 PM, 17 Dec 2026', 1662, 78, 30], ['UPI Ref No: 600000000005 Copy', 1720, 78, 30],
  ['Personal Loan', 1870, 112, 22], ['Pre-approved', 1856, 628, 22], ['YES BANK', 1918, 544, 22],
])
const gpay = page([
  ...status, ['P', 248, 440, 50], ['From Demo Payer', 372, 284, 32], ['+91 ••••• •1234', 428, 348, 26], ['₹567', 526, 330, 100], ["example's gift", 724, 374, 30], ['Completed', 832, 400, 28], ['30 May 2026, 5:48 pm', 938, 290, 30],
  ['UCO Bank 1234', 1114, 250, 30], ['UPI reference number', 1258, 98, 28], ['600000000006', 1316, 98, 28], ['To: DEMO USER', 1402, 98, 28], ['••••1234@okicici on Google Pay', 1460, 98, 30], ['From: Demo  Payer (State Bank of India)', 1546, 98, 30], ['••••er40@oksbi on Google Pay', 1604, 98, 30],
  ['Google transaction ID', 1690, 98, 30], ['CICAgAAAAAAAAA', 1750, 98, 28], ['Payments may take up to 3 working days to be', 1888, 138, 28], ['reflected in your account', 1926, 286, 28],
])

describe('payment screens', () => {
  it.each([
    ['Amazon Pay', amazon('₹206.86'), { paymentAmount: 206.86, paymentType: 'DEBIT', paymentReceiver: 'Burger King', payeeId: 'burgerking-1.abcd@kotakpay', paymentCategory: 'Food', paymentApp: 'Amazon Pay', bank: 'UCO', ref: '600000000001', timestamp: at(2026, 12, 17, 12, 7) }],
    ['super.money', superMoney, { paymentAmount: 18, paymentType: 'CREDIT', paymentReceiver: 'Demo Friend', payeeId: 'demofriend@ptyes', paymentCategory: 'Other income', paymentApp: 'super.money', bank: 'UCO', ref: '600000000002', timestamp: at(2026, 12, 9, 11, 24) }],
    ['BHIM', bhim, { paymentAmount: 140, paymentType: 'DEBIT', paymentReceiver: 'Swiggy', payeeId: 'upiswiggy@icici', paymentCategory: 'Food', paymentApp: 'BHIM', bank: 'Kotak', ref: '600000000003', timestamp: at(2026, 11, 2, 19, 16) }],
    ['PhonePe', phonepe, { paymentAmount: 740, paymentType: 'CREDIT', paymentReceiver: 'Demo Payer', payeeId: undefined, paymentCategory: 'Other income', paymentApp: 'PhonePe', ref: '600000000004', timestamp: at(2026, 12, 13, 21, 58) }],
    ['Paytm', paytm, { paymentAmount: 250, paymentType: 'CREDIT', paymentReceiver: 'Daddy', payeeId: undefined, paymentCategory: 'Family', paymentApp: 'Paytm', bank: 'UCO', ref: '600000000005', timestamp: at(2026, 12, 17, 13, 9) }],
    ['Google Pay', gpay, { paymentAmount: 567, paymentType: 'CREDIT', paymentReceiver: 'Demo Payer', paymentCategory: 'Gift', paymentApp: 'Google Pay', bank: 'UCO', ref: '600000000006', timestamp: at(2026, 5, 30, 17, 48) }],
  ])('%s', (_, screen, want) => {
    const r = parseScreenshot(screen)
    expect({ confidence: r.confidence, ...r.tx }).toMatchObject({ confidence: 'high', ...want })
  })
  it('reads the amount however the rupee sign came out, and says so when it cannot be sure', () => {
    for (const a of ['206.86', '?206.86', 'R206.86', '₹ 206.86', '₹206,86', '₹206 .86']) expect(parseScreenshot(amazon(a)).tx?.paymentAmount, a).toBe(206.86)
    expect(parseScreenshot(amazon('7206.86')).check).toBe(true)
    expect(parseScreenshot(amazon('₹206.86')).check).toBeUndefined()
  })
  it('an old receipt completes the entry of its own day instead of adding one for today', () => {
    write(KEYS.transactions, []); write(KEYS.captureLog, [])
    processCaptured([{ id: 1, pkg: 'sms:UCOBNK', title: '', text: 'Rs.206.86 debited from a/c XX1234 on 17-12-26. UPI Ref 600000000001. Avl bal Rs.5,000', ts: at(2026, 12, 17, 12, 8) }])
    expect(matchShared(parseScreenshot(amazon('₹206.86')).tx!)).not.toBeNull()
    expect(read<Transaction[]>(KEYS.transactions, [])).toMatchObject([{ paymentReceiver: 'Burger King', paymentAmount: 206.86 }])
  })
})

describe('sharing a receipt completes the entry you have', () => {
  const T = at(2026, 12, 17, 12, 7)
  const saved = (over: Partial<Transaction>) => write(KEYS.transactions, [{ id: 'a', paymentAmount: 206.86, paymentType: 'DEBIT', paymentReceiver: 'Bank debit', paymentCategory: 'Others', timestamp: T, ...over }])
  const share = () => { const hit = matchShared(parseScreenshot(amazon('₹206.86')).tx!); return { hit, all: read<Transaction[]>(KEYS.transactions, []) } }
  beforeEach(() => { write(KEYS.paymentMethods, []); write(KEYS.payeeNames, {}) })

  it('adds everything that is missing: name, category, app, bank, reference, UPI id, date and time', () => {
    saved({ timestamp: at(2026, 12, 17, 0, 0), timeUnknown: true })
    const { hit, all } = share()
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ paymentReceiver: 'Burger King', paymentCategory: 'Food', paymentApp: 'Amazon Pay', bank: 'UCO', ref: '600000000001', payeeId: 'burgerking-1.abcd@kotakpay', timestamp: T })
    expect(all[0].timeUnknown).toBeUndefined()
    expect(describeUpdate(hit!, all[0])).toEqual(['name', 'category', 'payment app', 'bank', 'reference', 'UPI ID', 'date and time'])
  })
  it('the same reference corrects a wrong day and a "₹" read as 7', () => {
    saved({ ref: '600000000001', timestamp: at(2026, 12, 23, 11, 43), paymentAmount: 7206.86, paymentReceiver: 'Burger King' })
    expect(share().all).toMatchObject([{ timestamp: T, paymentAmount: 206.86, paymentCategory: 'Food' }])
  })
  it('keeps what you reviewed, and never lets another reference in', () => {
    const own = { ref: '600000000001', timestamp: at(2026, 12, 16, 9, 0), paymentReceiver: 'Lunch', paymentCategory: 'Snacks', reviewed: true }
    saved(own)
    expect(share().all).toMatchObject([{ ...own, paymentApp: 'Amazon Pay' }])
    saved({ ref: '600000000099' })
    expect(share().hit).toBeNull()
  })
  it('opening an old receipt again in the payment app does not move the payment to today', () => {
    saved({ ref: '600000000001', paymentReceiver: 'Burger King' })
    const seen = { ...parseScreenshot(amazon('₹206.86')).tx!, timestamp: Date.now(), autoCaptured: true }
    expect(mergeIntoExisting(seen, 'screen')).not.toBeNull()
    expect(read<Transaction[]>(KEYS.transactions, [])[0].timestamp).toBe(T)
  })
  it('reads the same when every line sits a few pixels off', () => {
    let seed = 7
    const wobble = () => { seed = (seed * 16807) % 2147483647; return (seed % 9) - 4 }
    for (const [screen, amount, who] of [[amazon('₹206.86'), 206.86, 'Burger King'], [superMoney, 18, 'Demo Friend'], [bhim, 140, 'Swiggy'], [phonepe, 740, 'Demo Payer'], [paytm, 250, 'Daddy'], [gpay, 567, 'Demo Payer']] as const) {
      const want = parseScreenshot(screen).tx!
      for (let i = 0; i < 40; i++) {
        const tx = parseScreenshot({ ...screen, lines: screen.lines.map((l) => ({ ...l, top: l.top + wobble(), left: l.left + wobble() })) }).tx
        expect(tx).toMatchObject({ paymentAmount: amount, paymentReceiver: who, timestamp: want.timestamp, ref: want.ref })
      }
    }
  })
})

describe('bills and invoices', () => {
  beforeEach(() => write(KEYS.transactions, []))
  it.each([
    ['restaurant', ['Example Biryani House', '12 Some Road, Pune', ['Bill No: 1042', 'Date: 17/12/2026'], ['Chicken Biryani', '2', '560.00'], ['Sub Total', '620.00'], ['CGST 2.5%', '15.50'], ['Grand Total', '651.00'], 'Also available on Zomato', 'Thank you visit again'], { paymentAmount: 651, paymentReceiver: 'Example Biryani House' }],
    ['shop invoice', ['TAX INVOICE', 'Sold By: Example Retail Pvt Ltd', ['Invoice Date', '15.12.2026'], ['Qty', 'Rate', 'Total'], ['USB Cable', '1', '299.00'], ['Total Qty', '1'], ['Total Tax', '45.61'], ['Total', '₹299.00']], { paymentAmount: 299, paymentReceiver: 'Example Retail Pvt Ltd', paymentCategory: 'Others', timestamp: at(2026, 12, 15, 12, 0) }],
    ['bill payment', ['Bill Payment Successful', '₹1,845.00', ['Biller', 'Example Power Distribution'], ['Consumer Number', '1234567890'], ['Payment Mode', 'UPI'], ['Date', '17 Dec 2026, 6:05 PM']], { paymentAmount: 1845, paymentReceiver: 'Example Power Distribution', timestamp: at(2026, 12, 17, 18, 5) }],
    ['food order', ['ORDER #123456789', 'Delivered', 'Example Pizza', ['1 x Margherita', '₹299'], ['Item Total', '₹299.00'], ['Discount', '-₹60'], ['Bill Total', '₹274.00'], 'Paid Via UPI'], { paymentAmount: 274, paymentReceiver: 'Example Pizza', paymentCategory: 'Food' }],
    ['quick commerce', ['Order summary', ['MRP', '₹410'], ['Item total', '₹360'], ['Handling charge', '+₹5'], ['Bill total', '₹365'], 'Paid Online', 'blinkit'], { paymentAmount: 365, paymentReceiver: 'Blinkit' }],
    ['cab', ['Uber', 'Thanks for riding, Demo', ['Total', '₹186.40'], ['Trip fare', '₹170.00'], ['Cash', '₹186.40'], '17 December 2026 8:14 am'], { paymentAmount: 186.4, paymentReceiver: 'Uber' }],
    ['fuel', ['EXAMPLE FUEL STATION', '17/12/26 18:22', ['Rate/Ltr', '103.44'], ['Volume(L)', '4.83'], ['Amount(Rs)', '500.00']], { paymentAmount: 500, paymentCategory: 'Fuel', timestamp: at(2026, 12, 17, 18, 22) }],
    ['card slip', ['EXAMPLE STORE', 'SALE', 'DATE: 17/12/26 TIME: 18:22', 'RRN 600000000007', ['BASE AMT', 'RS 899.00'], 'TRANSACTION APPROVED', 'CREDIT CARD'], { paymentAmount: 899, paymentReceiver: 'Example Store', paymentSource: 'CREDIT_CARD', ref: '600000000007' }],
    ['refund', ['Refund Successful', '₹450', 'Refund from Example Store', '17 Dec 2026, 12:07 PM'], { paymentAmount: 450, paymentType: 'CREDIT', paymentReceiver: 'Example Store', paymentCategory: 'Refund' }],
  ])('%s', (_, rows, want) => { expect(parseScreenshot(bill(rows)).tx).toMatchObject(want) })

  it('a bill that is due is only a guess to check; one that is paid is not', () => {
    const due = ['Example Power Distribution Ltd', 'Electricity Bill', ['Bill Date', '05-Dec-2026'], ['Due Date', '20-Dec-2026'], ['Amount Payable', '₹1,845.00']]
    expect(parseScreenshot(bill(due))).toMatchObject({ check: true, tx: { paymentAmount: 1845 } })
    expect(parseScreenshot(bill([...due, 'Paid successfully'])).check).toBeUndefined()
  })
  it('never saves what was not paid, or a whole list as one payment', () => {
    for (const rows of [
      ['Payment Failed', '₹206.86', 'Paid to', 'Burger King'],
      ['Payment Processing', '₹206.86', 'Paying to', 'Burger King', 'Your payment is being processed'],
      ['Your cart', ['Item total', '₹360'], ['To pay', '₹365'], 'Proceed to pay'],
      ['Demo Friend requested ₹500', 'Pay', 'Decline'],
      ['Transaction History', ['Example Cafe', '₹120'], ['Example Store', '₹899'], ['Demo Friend', '₹500']],
    ]) expect(parseScreenshot(bill(rows)).tx, String(rows[0])).toBeNull()
  })
  it('reads dates in every shape, and skips numbers that only look like one', () => {
    expect(parseDate('88 amazon pay 17 Dec 2026, 12:07 PM')?.ts).toBe(at(2026, 12, 17, 12, 7))
    expect(parseDate('Due date: 31 Dec 2026 Paid 05-Dec-26 18:20')?.ts).toBe(at(2026, 12, 5, 18, 20))
    expect(parseDate('2026-12-05T18:20:11')?.ts).toBe(at(2026, 12, 5, 18, 20))
    expect(parseDate('99 May 45')).toBeUndefined()
  })
})
