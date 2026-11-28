// The full receipt of a group or trip, packed into the pay link so the pay page can show who paid what, when, and how it settles.
// Nothing is uploaded: the receipt rides in the part of the link after "#", which the friend's browser never sends anywhere.
import { calculateProjectBalances, simplifyDebts, type SplitPerson, type SplitProject, type SplitRow, type SplitTxn } from './split'

/** Short keys keep the link short. e: [time, what, amount, payer, shares [person, amount][], 1 when it is a settlement, category]. */
export interface TripReceipt {
  n: string
  m: string[]
  e: [number, string, number, number, [number, number][], 0 | 1, string?][]
  /** What it takes to settle the group: [from, to, amount]. */
  s: [number, number, number][]
}

/** Longest receipt we put in a link. A longer one is left out and the link still pays; chat apps cut very long links. */
const MAX_CHARS = 8000

export function buildTripReceipt(project: SplitProject, people: SplitPerson[], txns: SplitTxn[], rows: SplitRow[]): TripReceipt | null {
  const members = people.filter((p) => p.projectId === project.id)
  const idx = new Map(members.map((p, i) => [p.id, i]))
  const mine = txns.filter((t) => t.projectId === project.id && idx.has(t.payerId)).sort((a, b) => a.date - b.date)
  if (!mine.length) return null
  const byTxn = new Map<string, SplitRow[]>()
  for (const r of rows) byTxn.set(r.transactionId, [...(byTxn.get(r.transactionId) ?? []), r])
  const e = mine.map((t): TripReceipt['e'][number] => [
    t.date, t.description.slice(0, 60), t.amount, idx.get(t.payerId)!,
    (byTxn.get(t.id) ?? []).filter((r) => idx.has(r.personId)).map((r) => [idx.get(r.personId)!, r.splitAmount]), t.transactionType === 'SETTLEMENT' ? 1 : 0, t.category,
  ])
  const s = simplifyDebts(calculateProjectBalances(project.id, members, mine, rows)).map((t): [number, number, number] => [idx.get(t.from)!, idx.get(t.to)!, t.amount])
  return { n: project.name.slice(0, 60), m: members.map((p) => p.name.slice(0, 40)), e, s }
}

/** The receipt as text safe to put after "#" (URL-safe base64 of its deflated JSON), or undefined when there is none or it is too long. */
export async function encodeReceipt(r: TripReceipt | null): Promise<string | undefined> {
  if (!r) return undefined
  const bytes = new Uint8Array(await new Response(new Blob([JSON.stringify(r)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
  let bin = ''
  bytes.forEach((b) => { bin += String.fromCharCode(b) })
  const out = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return out.length <= MAX_CHARS ? out : undefined
}
