import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon, Sheet, SheetHeader, Spinner, Toggle, useToast } from '../ui/ui'
import { applySorting, suggestCategories, unsortedPayees, type SortIdea } from '../../lib/capture/aiSort'
import { formatPrice, plural } from '../../lib/core/format'
import type { Transaction } from '../../lib/core/types'

/** Payments left in "Others", sorted by the AI from their payee names. Nothing changes until the user approves it. */
export default function AISort({ all }: { all: Transaction[] }) {
  const [open, setOpen] = useState(false)
  const [ideas, setIdeas] = useState<SortIdea[] | null>(null)
  const [off, setOff] = useState<string[]>([])
  const [error, setError] = useState('')
  const toast = useToast()
  const payees = unsortedPayees(all)
  const count = payees.reduce((a, p) => a + p.times, 0)
  if (payees.length < 3 && !open) return null
  const start = async () => {
    setOpen(true); setIdeas(null); setError(''); setOff([])
    try { setIdeas(await suggestCategories(payees)) } catch (e) { setError(e instanceof Error ? e.message : 'Could not sort these. Try again.') }
  }
  const chosen = (ideas ?? []).filter((i) => !off.includes(i.name))
  return (
    <>
      <button className="card mini-card" onClick={start}>
        <span className="icon-tile" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}><Icon name="sparkles" size={20} /></span>
        <span className="grow" style={{ textAlign: 'left' }}><b>Sort {plural(count, 'payment')} in “Others”</b><span className="dim small" style={{ display: 'block' }}>The AI suggests a category from the payee names. You approve them.</span></span>
        <span className="chev"><Icon name="chevron" size={18} /></span>
      </button>
      {/* in the page body: the animated tab it sits in would place and clip it */}
      {createPortal(<Sheet open={open} onClose={() => setOpen(false)} full>
        <SheetHeader title="Sort payments" sub="Turn off any that look wrong" onClose={() => setOpen(false)} />
        {error ? <div className="card pad error-text">{error}</div>
          : !ideas ? <div className="row small muted" style={{ gap: 8 }}><Spinner /> Looking at {plural(payees.length, 'payee')}…</div>
          : ideas.length === 0 ? <div className="empty"><b>Nothing to suggest</b>These names look like people, or do not say what was bought. You can set their category by hand.</div>
          : (
            <div className="col" style={{ gap: 14 }}>
              <div className="card">{ideas.map((i) => (
                <div key={i.name} className="list-row">
                  <div className="grow" style={{ minWidth: 0 }}><div className="ellipsis">{i.name}</div><div className="dim small">{plural(i.times, 'payment')} · {formatPrice(i.total, { round: true })} → <b style={{ color: 'var(--text)' }}>{i.category}</b></div></div>
                  <Toggle on={!off.includes(i.name)} label={`${i.name} to ${i.category}`} onChange={(v) => setOff((o) => (v ? o.filter((n) => n !== i.name) : [...o, i.name]))} />
                </div>
              ))}</div>
              {ideas.length < payees.length && <p className="dim small" style={{ margin: 0 }}>{plural(payees.length - ideas.length, 'other payee')} left alone: the name looks like a person or does not say what was bought.</p>}
              <p className="dim small" style={{ margin: 0 }}>New payments to these payees will follow. You can change that in Settings → Category rules.</p>
              <button className="btn block" disabled={!chosen.length} onClick={() => { const n = applySorting(chosen); setOpen(false); toast(`${plural(n, 'payment')} sorted`) }}>Sort {plural(chosen.reduce((a, i) => a + i.times, 0), 'payment')}</button>
            </div>
          )}
      </Sheet>, document.body)}
    </>
  )
}
