// Where the month is heading, and what next month will likely cost. Worked out on the phone from the user's own records, so the figures
// are the app's; when AI is on it is given these figures to explain, and never asked to work them out.
import { read, KEYS } from '../core/storage'
import { committedCategories, isCommittedOutflow, isIncome, isPersonalSpend } from '../core/money'
import { getCategories } from '../core/data'
import { formatPrice, monthShort } from '../core/format'
import { currentPlan } from './plan'
import { expectedItems } from './calendar'
import type { Commitment, Transaction } from '../core/types'

export interface CatOutlook { cat: string; amount: number; usual: number }
export interface Outlook {
  label: string
  nextLabel: string
  isCurrent: boolean
  day: number
  days: number
  /** Personal spending so far, as on Home. */
  spent: number
  /** Personal spending by the end of the month, if it goes on like this. */
  projected: number
  /** The plan's limit; null when there is none. */
  limit: number | null
  /** A usual month: the average of up to three full months before this one. Null without a full month. */
  usual: number | null
  next: number
  cats: CatOutlook[]
  months: { label: string; spent: number; income: number; familyAndBills: number }[]
}

const sum = (xs: Transaction[]) => xs.reduce((a, t) => a + t.paymentAmount, 0)

export function monthOutlook(all: Transaction[], year: number, month: number, now = new Date()): Outlook {
  const commitments = read<Commitment[]>(KEYS.commitments, [])
  const committed = committedCategories(commitments)
  const known = getCategories()
  const rowsOf = (d: Date) => all.filter((t) => { const x = new Date(t.timestamp); return x.getFullYear() === d.getFullYear() && x.getMonth() === d.getMonth() })
  const spends = (d: Date) => rowsOf(d).filter((t) => isPersonalSpend(t, committed))
  const byCat = (xs: Transaction[]) => {
    const m = new Map<string, number>()
    for (const t of xs) { const c = known.includes(t.paymentCategory) ? t.paymentCategory : 'Others'; m.set(c, (m.get(c) ?? 0) + t.paymentAmount) }
    return m
  }
  const cur = new Date(year, month, 1), next = new Date(year, month + 1, 1)
  const isCurrent = year === now.getFullYear() && month === now.getMonth()
  const days = new Date(year, month + 1, 0).getDate()
  const day = isCurrent ? now.getDate() : days

  // full months only: the month the records start in is left out unless they start in its first days
  const first = new Date(all.reduce((a, t) => Math.min(a, t.timestamp), Infinity))
  const from = first.getDate() <= 5 ? new Date(first.getFullYear(), first.getMonth(), 1) : new Date(first.getFullYear(), first.getMonth() + 1, 1)
  const past = [1, 2, 3, 4, 5].map((k) => new Date(year, month - k, 1)).filter((d) => d >= from)
  const base = past.slice(0, 3)
  const avg = (f: (d: Date) => number) => base.reduce((a, d) => a + f(d), 0) / base.length

  const mine = spends(cur)
  const spent = sum(mine)
  const usual = base.length ? avg((d) => sum(spends(d))) : null
  // early in the month a few days say little, so the usual pace counts for more; later this month's own pace does
  const w = day / days
  const rate = usual === null ? spent / day : w * (spent / day) + (1 - w) * (usual / days)
  const projected = Math.round(spent + rate * (days - day))

  const now10 = day >= 10 || !base.length // this month only counts towards the next one once it has some days in it
  const n = base.length + (now10 ? 1 : 0)
  const scale = spent > 0 ? projected / spent : 1
  const curCat = byCat(mine), pastCat = base.map((d) => byCat(spends(d)))
  const cats = [...new Set([...curCat.keys(), ...pastCat.flatMap((m) => [...m.keys()])])].map((cat): CatOutlook => {
    const before = pastCat.reduce((a, m) => a + (m.get(cat) ?? 0), 0)
    return { cat, amount: Math.round((before + (now10 ? (curCat.get(cat) ?? 0) * scale : 0)) / n), usual: base.length ? Math.round(before / base.length) : 0 }
  }).sort((a, b) => b.amount - a.amount)

  const plan = currentPlan(all, year, month, commitments)
  return {
    label: `${monthShort(month)} ${year}`, nextLabel: `${monthShort(next.getMonth())} ${next.getFullYear()}`, isCurrent, day, days, spent: Math.round(spent), projected,
    limit: plan.limit > 0 && (!plan.student || plan.capped) ? plan.limit : null, usual: usual === null ? null : Math.round(usual),
    next: Math.round(((usual ?? 0) * base.length + (now10 ? projected : 0)) / n), cats,
    months: [...past].reverse().concat(cur).map((d) => { const r = rowsOf(d); return { label: `${monthShort(d.getMonth())} ${d.getFullYear()}`, spent: Math.round(sum(spends(d))), income: Math.round(sum(r.filter(isIncome))), familyAndBills: Math.round(sum(r.filter((t) => isCommittedOutflow(t, committed)))) } }),
  }
}

const money = (n: number) => formatPrice(n, { round: true })

/** The outlook in a sentence or two, for the chat. */
export function outlookText(o: Outlook): string {
  const plan = o.limit === null ? '' : o.projected > o.limit ? `, about ${money(o.projected - o.limit)} over your plan` : `, about ${money(o.limit - o.projected)} inside your plan`
  return `You have spent ${money(o.spent)} in ${o.label}${o.isCurrent ? ` and are heading for about ${money(o.projected)}` : ''}${plan}. ${o.nextLabel} will likely cost about ${money(o.next)}${o.cats[0] ? `, most of it on ${o.cats.slice(0, 2).map((c) => c.cat).join(' and ')}` : ''}.`
}

/** The figures the AI is given to explain. */
export function outlookData(all: Transaction[], o: Outlook, year: number, month: number) {
  const committed = committedCategories(read<Commitment[]>(KEYS.commitments, []))
  const plan = currentPlan(all, year, month, read<Commitment[]>(KEYS.commitments, []))
  const places = new Map<string, { times: number; total: number }>()
  let weekend = 0
  for (const t of all) {
    const d = new Date(t.timestamp)
    if (d.getFullYear() !== year || d.getMonth() !== month || !isPersonalSpend(t, committed)) continue
    if (d.getDay() % 6 === 0) weekend += t.paymentAmount
    const p = places.get(t.paymentReceiver) ?? { times: 0, total: 0 }
    places.set(t.paymentReceiver, { times: p.times + 1, total: Math.round(p.total + t.paymentAmount) })
  }
  return {
    month: o.label, dayOfMonth: `${o.day} of ${o.days}`, monthIsOver: !o.isCurrent,
    personalSpendingSoFar: o.spent, likelyByMonthEnd: o.projected, usualMonth: o.usual, likelyNextMonth: { month: o.nextLabel, total: o.next },
    plan: { income: plan.income, familyAndBills: plan.committed, savingTarget: plan.saveTarget, spendingLimit: o.limit, leftToSpend: o.limit === null ? null : plan.left, perDayToStayInside: o.isCurrent && o.limit !== null ? plan.perDay : null },
    categories: o.cats.slice(0, 10).map((c) => ({ name: c.cat, soFar: Math.round(sum(all.filter((t) => { const d = new Date(t.timestamp); return d.getFullYear() === year && d.getMonth() === month && isPersonalSpend(t, committed) && t.paymentCategory === c.cat }))), usual: o.usual === null ? null : c.usual, likelyNextMonth: c.amount })),
    lastMonths: o.months, topPlaces: [...places].sort((a, b) => b[1].total - a[1].total).slice(0, 8).map(([name, p]) => ({ name, ...p })),
    weekendShare: o.spent > 0 ? `${Math.round((weekend / o.spent) * 100)}%` : null,
    billsStillDue: o.isCurrent ? expectedItems(year, month).filter((i) => !i.done && i.flow === 'out' && i.date >= new Date().setHours(0, 0, 0, 0)).map((i) => ({ what: i.title, amount: Math.round(i.amount), day: new Date(i.date).getDate() })).slice(0, 12) : [],
  }
}
