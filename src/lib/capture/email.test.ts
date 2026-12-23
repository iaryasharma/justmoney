import { beforeEach, describe, expect, it } from 'vitest'
import { write, KEYS } from '../core/storage'
import { addTransaction, getAll, isBlockEvent, updateTransaction } from '../core/data'
import { processCaptured } from './autocapture'
import { importText, matchShared } from './capture'
import { parseBankEmail } from './email'
import { describeUpdate } from './samePayment'
import { unconfirmed } from '../notify/alerts'
import type { NewTransaction } from '../core/types'

const now = new Date(2026, 11, 23, 10, 15).getTime()
const gmail = (id: number, text: string, title = 'HDFC Bank InstaAlerts', ts = now) => ({ id, pkg: 'com.google.android.gm', title, text, ts })
const HDFC = 'Dear Customer, Rs.120.00 has been debited from account 1234 to VPA blinkit.rzp@hdfcbank BLINKIT on 23-12-26. Your UPI transaction reference number is 634512987010. If you did not authorize this transaction, please report it by calling 18002586161 or SMS BLOCK UPI to 7308080808.'
const reset = () => { for (const k of [KEYS.transactions, KEYS.captureLog, KEYS.paymentMethods]) write(k, []); write(KEYS.payeeNames, {}) }

describe('bank alert e-mails', () => {
  beforeEach(reset)

  it.each([
    ['HDFC', HDFC, 'DEBIT', 120, 'Blinkit', '634512987010'],
    ['HDFC, name in brackets', 'Dear Customer, Greetings from HDFC Bank! Rs.120.00 is debited from your account ending 1234 towards VPA q123456@ybl (RAHUL SHARMA) on 23-12-26. UPI transaction reference no.: 634512987011.', 'DEBIT', 120, 'Rahul Sharma', '634512987011'],
    ['ICICI card', 'Dear Customer, Your ICICI Bank Credit Card XX1234 has been used for a transaction of INR 240.00 on Dec 23, 2026 at 10:15:20. Info: BLINKIT. The Available Credit Limit on your card is INR 50,000.00', 'DEBIT', 240, 'Blinkit', undefined],
    ['Axis', 'Dear Arjun, We wish to inform you that INR 120.00 has been debited from your A/c no. XX1234 on 23-12-2026 10:11:12 IST by UPI/P2M/634512987013/BLINKIT.', 'DEBIT', 120, 'Blinkit', '634512987013'],
    ['SBI', 'Dear UPI user A/C X1234 debited by 120.0 on date 23Dec26 trf to BLINKIT Refno 634512987014. If not u? call 1800111109. -SBI', 'DEBIT', 120, 'Blinkit', '634512987014'],
    ['Kotak', 'Dear Customer, Your UPI payment of Rs. 120 from Kotak Bank A/c X1234 to blinkit@ybl on 23 Dec 26 was successful. UPI Reference Number is 634512987015.', 'DEBIT', 120, 'Blinkit', '634512987015'],
    ['HDFC credit', 'Dear Customer, Rs.120.00 is successfully credited to your account **1234 by VPA friend.a@ybl RAHUL SHARMA on 23-12-26. Your UPI transaction reference number is 634512987016.', 'CREDIT', 120, 'Rahul Sharma', '634512987016'],
  ])('%s: as text and as a screenshot of the mail', (_n, mail, paymentType, paymentAmount, paymentReceiver, ref) => {
    const want = { paymentType, paymentAmount, paymentReceiver }
    const shot = `You have done a UPI txn\nInbox\nBank Alerts\n10:12 AM\nto me\n${mail.replace(/(.{30,40}) /g, '$1\n')}\nReply\nForward`
    for (const text of [mail, shot]) {
      const tx = parseBankEmail(text, true)
      expect(tx).toMatchObject(want)
      expect(tx?.ref).toBe(ref)
      expect(new Date(tx!.timestamp!).toDateString()).toBe(new Date(now).toDateString())
    }
  })

  it('is not fooled by order mails, offers, OTPs or a mail that names no bank', () => {
    processCaptured([
      gmail(1, 'Dear Arjun, you paid Rs.120 to Blinkit. Order #12345 is on its way', 'Blinkit'),
      gmail(2, 'Dear Customer, your OTP for a transaction of Rs.500 on HDFC Bank Card XX1234 is 123456'),
      gmail(3, 'Dear Customer, get Rs.500 cashback when you spend on your HDFC Bank card. Apply now'),
      gmail(4, 'Dear Customer, Rs.120.00 has been debited from account 1234 on 23-12-26.', 'Support'),
    ])
    expect(getAll()).toHaveLength(0)
  })

  it('SMS, mail and app notification of one payment stay one entry, in any order', () => {
    const items = [
      { id: 1, pkg: 'sms:VM-HDFCBK-T', title: 'VM-HDFCBK-T', text: 'Rs.120.00 debited from A/c XX1234 on 23-12-26 by UPI. Avl Bal Rs.5000', ts: now },
      gmail(2, HDFC, undefined, now + 20000),
      { id: 3, pkg: 'net.one97.paytm', title: 'Paid ₹120 to Blinkit', text: 'Tap to view', ts: now + 5000 },
    ]
    for (const order of [[0, 1, 2], [1, 0, 2], [2, 1, 0], [1, 2, 0]]) {
      reset()
      for (const i of order) processCaptured([items[i]])
      expect(getAll(), String(order)).toHaveLength(1)
      expect(getAll()[0]).toMatchObject({ paymentReceiver: 'Blinkit', ref: '634512987010', paymentApp: 'Paytm' })
    }
  })

  it('two different payments of the same small amount stay two', async () => {
    const mail = (who: string, ref: string) => `Dear Customer, Rs.20.00 has been debited from HDFC Bank account 1234 to VPA ${who.toLowerCase()}x@ybl ${who} STORE on 23-12-26. Your UPI transaction reference number is ${ref}.`
    await importText(mail('RAMESH', '634512987021'))
    const r = await importText(mail('SURESH', '634512987022'))
    expect(r.added).toHaveLength(1)
    expect((await importText(mail('SURESH', '634512987022'))).updated).toBe(1)
    expect(getAll()).toHaveLength(2)
  })

  it('"SMS BLOCK UPI" advice is not an IPO block, a real one still is', () => {
    expect(isBlockEvent('Sent Rs.50 From HDFC Bank A/C *1234 To Rahul On 23/12/26 Ref 634512987010 Not You? Call 18002586161/SMS BLOCK UPI to 7308080808')).toBe(false)
    expect(isBlockEvent('Rs 15000 blocked in your a/c for IPO application')).toBe(true)
  })
})

describe('a receipt shared for a payment already captured', () => {
  beforeEach(reset)
  const save = (t: Partial<NewTransaction>) => addTransaction({ paymentAmount: 90, paymentType: 'DEBIT', paymentReceiver: 'Bank debit', paymentCategory: 'Others', timestamp: now, autoCaptured: true, seenIn: ['bank'], ...t })
  const receipt = (t: Partial<NewTransaction> = {}): NewTransaction => ({ paymentAmount: 90, paymentType: 'DEBIT', paymentReceiver: 'Blinkit', paymentCategory: 'Grocery', paymentApp: 'Amazon Pay', paymentSource: 'BANK', ref: '634512987010', timestamp: now + 60000, ...t })

  it('fills in every missing detail and says which', () => {
    save({})
    const before = matchShared(receipt())!
    const after = getAll()[0]
    expect(getAll()).toHaveLength(1)
    expect(after).toMatchObject({ paymentReceiver: 'Blinkit', paymentCategory: 'Grocery', paymentApp: 'Amazon Pay', paymentSource: 'BANK', ref: '634512987010' })
    expect(describeUpdate(before, after)).toEqual(['name', 'category', 'payment app', 'reference'])
  })

  it.each(['Razorpay Software Pvt Ltd', 'AMAZON PAY INDIA', 'HDFC Bank', 'UPI'])('replaces %s, which only carried the money', (carrier) => {
    save({ paymentReceiver: carrier, paymentCategory: /amazon/i.test(carrier) ? 'Shopping' : 'Others' })
    expect(matchShared(receipt())).toBeTruthy()
    expect(getAll()).toHaveLength(1)
    expect(getAll()[0]).toMatchObject({ paymentReceiver: 'Blinkit', paymentCategory: 'Grocery' })
  })

  it('keeps what you edited', () => {
    save({ paymentReceiver: 'Rahul' })
    updateTransaction(getAll()[0].id, { paymentCategory: 'Rent', reviewed: true })
    expect(matchShared(receipt({ paymentReceiver: 'Rahul Sharma', paymentCategory: 'Food' }))).toBeTruthy()
    expect(getAll()[0]).toMatchObject({ paymentReceiver: 'Rahul', paymentCategory: 'Rent', ref: '634512987010' })
  })

  it('an app order number does not hide the match, and the bank reference replaces it', () => {
    save({ paymentReceiver: 'Blinkit', ref: '998877665' })
    expect(matchShared(receipt())).toBeTruthy()
    expect(getAll()[0].ref).toBe('634512987010')
    expect(matchShared(receipt({ ref: '634512987999' }))).toBeNull() // two UPI references are two payments
  })

  it('picks the right one of several, by name then by time', () => {
    save({ timestamp: now - 600000 }); save({ timestamp: now - 1000 }); save({ paymentReceiver: 'Blinkit', timestamp: now - 900000 })
    expect(matchShared(receipt())!.timestamp).toBe(now - 900000)
    expect(matchShared(receipt({ paymentReceiver: 'Zepto', ref: undefined }))!.timestamp).toBe(now - 1000)
  })
})

it('a small payment with no SMS is not called unconfirmed from January 2027, a large one still is', () => {
  const at = new Date(2027, 0, 5).getTime()
  const t = (id: string, paymentAmount: number, seenIn: ('screen' | 'bank')[]) => ({ id, paymentAmount, paymentType: 'DEBIT' as const, paymentReceiver: 'X', paymentCategory: 'Others', timestamp: at, createdAt: at, updatedAt: at, seenIn })
  write(KEYS.attentionDismissed, [])
  expect(unconfirmed([t('a', 120, ['screen']), t('b', 900, ['screen']), t('c', 10, ['bank'])] as never, at + 2 * 86400000).map((x) => x.id)).toEqual(['b'])
})
