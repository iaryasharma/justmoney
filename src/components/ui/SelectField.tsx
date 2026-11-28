import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon, Sheet, SheetHeader } from './ui'

export interface SelectOption { id: string; label: string; icon?: ReactNode; sub?: string }

/**
 * A field that opens a list, instead of a wall of chips or the phone's own menu: it shows what is chosen, and tapping it opens a
 * searchable list with your most used choices on top. `none` adds a "None" row (for optional fields).
 *
 * It works inside another sheet: the list opens above it (in the page body, so the parent cannot clip or place it), and back or
 * Escape closes only the list. The chosen row is scrolled into view, the arrow keys move between rows, and focus returns to the field.
 */
export function SelectField({ title, value, options, recent = [], onChange, none, placeholder = 'Choose', searchAbove = 8, compact, disabled }: {
  title: string; value: string | null; options: SelectOption[]; recent?: string[]; onChange: (id: string | null) => void
  none?: string; placeholder?: string; searchAbove?: number
  /** A small field that sits inline (a currency beside an amount) instead of a full-width one. */
  compact?: boolean; disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const field = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const cur = options.find((o) => o.id === value) ?? null
  const searchable = options.length > searchAbove
  const shown = useMemo(() => options.filter((o) => !q.trim() || `${o.label} ${o.sub ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())), [options, q])
  const top = useMemo(() => (q.trim() ? [] : recent.map((id) => options.find((o) => o.id === id)).filter((o): o is SelectOption => !!o).slice(0, 4)), [recent, options, q])
  const close = () => { setOpen(false); setQ(''); field.current?.focus({ preventScroll: true }) }
  const pick = (id: string | null) => { onChange(id); close() }
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>('.sf-row') ?? [])]

  // on opening: bring the chosen row into view and focus it. A search box takes focus instead only with a keyboard and mouse: on a phone
  // it would raise the keyboard over the list.
  useEffect(() => {
    if (!open) return
    const sel = list.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    sel?.scrollIntoView({ block: 'center' })
    if (!(searchable && window.matchMedia('(pointer: fine)').matches)) (sel ?? rows()[0])?.focus({ preventScroll: true })
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const move = (e: KeyboardEvent, from: number) => {
    const all = rows()
    const to = e.key === 'ArrowDown' ? from + 1 : e.key === 'ArrowUp' ? from - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null
    if (to === null || !all.length) return
    e.preventDefault()
    all[Math.min(Math.max(to, 0), all.length - 1)].focus()
  }

  const row = (o: SelectOption) => (
    <button type="button" role="option" aria-selected={o.id === value} key={o.id} className={`sf-row${o.id === value ? ' on' : ''}`} onClick={() => pick(o.id)}>
      {o.icon && <span className="sf-ic">{o.icon}</span>}
      <span className="grow"><b>{o.label}</b>{o.sub && <span className="sf-sub">{o.sub}</span>}</span>
      {o.id === value && <Icon name="check" size={18} stroke={3} />}
    </button>
  )
  return (
    <>
      <button type="button" ref={field} className={`sf-field${compact ? ' compact' : ''}`} disabled={disabled} onClick={() => setOpen(true)} aria-haspopup="listbox" aria-expanded={open} aria-label={`${title}: ${cur?.label ?? none ?? placeholder}`}>
        {cur?.icon && <span className="sf-ic">{cur.icon}</span>}
        <span className={`grow${cur ? '' : ' dim'}`}>{cur?.label ?? (value === null && none ? none : placeholder)}</span>
        <span className="sf-chev"><Icon name="chevronDown" size={18} /></span>
      </button>
      {/* in the page body: a sheet inside another sheet would be placed and clipped by its parent */}
      {createPortal(<Sheet nested open={open} onClose={close}>
        <SheetHeader title={title} onClose={close} />
        {searchable && (
          <div className="row" style={{ position: 'relative', marginBottom: 10 }}>
            <span className="muted" style={{ position: 'absolute', left: 14, display: 'flex' }}><Icon name="search" size={18} /></span>
            <input
              className="input search-box" autoFocus={window.matchMedia('(pointer: fine)').matches} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label={`Search ${title}`}
              onKeyDown={(e) => { if (e.key === 'ArrowDown') move(e, -1); else if (e.key === 'Enter' && q.trim() && shown[0]) pick(shown[0].id) }}
            />
          </div>
        )}
        <div className="sf-list" role="listbox" aria-label={title} ref={list} onKeyDown={(e) => move(e, rows().indexOf(document.activeElement as HTMLElement))}>
          {none && !q.trim() && (
            <button type="button" role="option" aria-selected={value === null} className={`sf-row${value === null ? ' on' : ''}`} onClick={() => pick(null)}><span className="grow"><b>{none}</b></span>{value === null && <Icon name="check" size={18} stroke={3} />}</button>
          )}
          {top.length > 0 && <div className="sf-group">Most used</div>}
          {top.map(row)}
          {top.length > 0 && <div className="sf-group">All</div>}
          {shown.map(row)}
          {shown.length === 0 && <div className="empty small">Nothing matches “{q}”.</div>}
        </div>
      </Sheet>, document.body)}
    </>
  )
}
