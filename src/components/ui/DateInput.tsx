import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Icon, Sheet, SheetHeader } from './ui'

type Kind = 'date' | 'month' | 'time' | 'datetime-local'
/** The same handler shape as a native input (`e.target.value`), so a screen swaps the tag and keeps its code. */
type Change = (e: { target: { value: string } }) => void

const pad = (n: number) => String(n).padStart(2, '0')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const isoDay = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`
const todayIso = () => { const n = new Date(); return isoDay(n.getFullYear(), n.getMonth(), n.getDate()) }
const nowTime = () => { const n = new Date(); return `${pad(n.getHours())}:${pad(Math.round(n.getMinutes() / 5) * 5 % 60)}` }
const dayOf = (v: string) => (/^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '')
const timeOf = (kind: Kind, v: string) => { const t = kind === 'time' ? v : v.slice(11, 16); return /^\d{2}:\d{2}$/.test(t) ? t : '' }
const time12 = (t: string) => { const h = Number(t.slice(0, 2)); return `${h % 12 || 12}:${t.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}` }
const day12 = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`

function show(kind: Kind, v: string) {
  if (kind === 'month') return /^\d{4}-\d{2}$/.test(v) ? `${MONTHS[Number(v.slice(5, 7)) - 1]} ${v.slice(0, 4)}` : ''
  const d = dayOf(v), t = timeOf(kind, v)
  if (kind === 'date') return d ? day12(d) : ''
  if (kind === 'time') return t ? time12(t) : ''
  return d ? `${day12(d)}${t ? `, ${time12(t)}` : ''}` : ''
}

/**
 * A date, month or time field that opens the app's own picker instead of the phone's. It takes the props of an `<input>` it replaces
 * (value as "2026-11-28", "2026-11", "14:30" or "2026-11-28T14:30", min, max, onChange with `e.target.value`).
 */
export function DateInput({ type, value, onChange, min, max, className = 'input', style, disabled, 'aria-label': ariaLabel }: {
  type: Kind; value: string; onChange: Change; min?: string; max?: string; className?: string; style?: CSSProperties; disabled?: boolean; 'aria-label'?: string
}) {
  const [open, setOpen] = useState(false)
  const field = useRef<HTMLButtonElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [day, setDay] = useState('')
  const [time, setTime] = useState('')
  const [vy, setVy] = useState(0)
  const [vm, setVm] = useState(0)
  const hasDay = type !== 'time' && type !== 'month'
  const hasTime = type === 'time' || type === 'datetime-local'

  const openIt = () => {
    const d = dayOf(value) || todayIso()
    setDay(d); setTime(timeOf(type, value) || nowTime())
    setVy(type === 'month' && /^\d{4}-\d{2}$/.test(value) ? Number(value.slice(0, 4)) : Number(d.slice(0, 4))); setVm(Number(d.slice(5, 7)) - 1)
    setOpen(true)
  }
  const close = () => { setOpen(false); field.current?.focus({ preventScroll: true }) }
  const apply = (v: string) => { onChange({ target: { value: v } }); close() }
  const off = (s: string, len: number) => (!!min && s < min.slice(0, len)) || (!!max && s > max.slice(0, len))

  // the chosen hour and minute start in view
  useEffect(() => { if (open) body.current?.querySelectorAll('.df-col [aria-selected="true"]').forEach((e) => e.scrollIntoView({ block: 'center' })) }, [open])

  const step = (n: number) => { const d = new Date(vy, vm + n, 1); setVy(d.getFullYear()); setVm(d.getMonth()) }
  const first = new Date(vy, vm, 1).getDay()
  const total = new Date(vy, vm + 1, 0).getDate()
  const h24 = Number(time.slice(0, 2)) || 0, mins = Number(time.slice(3, 5)) || 0
  const setHM = (h: number, m: number) => setTime(`${pad(h)}:${pad(m)}`)
  const title = type === 'month' ? 'Choose month' : type === 'time' ? 'Choose time' : type === 'date' ? 'Choose date' : 'Choose date and time'
  const text = show(type, value)

  return (
    <>
      <button type="button" ref={field} className={`${className} df-field`} style={style} disabled={disabled} onClick={openIt} aria-haspopup="dialog" aria-expanded={open} aria-label={`${ariaLabel ?? title}: ${text || 'not set'}`}>
        <span className={`grow${text ? '' : ' dim'}`}>{text || (type === 'time' ? 'Set time' : type === 'month' ? 'Set month' : 'Set date')}</span>
        <span className="sf-chev"><Icon name={type === 'time' ? 'bell' : 'calendar'} size={18} /></span>
      </button>
      {createPortal(<Sheet nested open={open} onClose={close}>
        <SheetHeader title={title} onClose={close} />
        <div ref={body}>
          {type === 'month' && (
            <>
              <div className="df-nav"><button type="button" className="icon-btn" aria-label="Previous year" onClick={() => setVy(vy - 1)}><Icon name="back" size={18} /></button><b>{vy}</b><button type="button" className="icon-btn" aria-label="Next year" onClick={() => setVy(vy + 1)}><span style={{ display: 'grid', transform: 'scaleX(-1)' }}><Icon name="back" size={18} /></span></button></div>
              <div className="df-months">
                {MONTHS.map((m, i) => { const v = `${vy}-${pad(i + 1)}`; return <button type="button" key={m} disabled={off(v, 7)} aria-pressed={value === v} className={`df-cell${value === v ? ' on' : ''}${v === todayIso().slice(0, 7) ? ' today' : ''}`} onClick={() => apply(v)}>{m}</button> })}
              </div>
            </>
          )}
          {hasDay && (
            <>
              <div className="df-nav"><button type="button" className="icon-btn" aria-label="Previous month" onClick={() => step(-1)}><Icon name="back" size={18} /></button><b>{MONTHS[vm]} {vy}</b><button type="button" className="icon-btn" aria-label="Next month" onClick={() => step(1)}><span style={{ display: 'grid', transform: 'scaleX(-1)' }}><Icon name="back" size={18} /></span></button></div>
              <div className="df-days">
                {DAYS.map((d, i) => <span key={i} className="df-dow">{d}</span>)}
                {Array.from({ length: first }, (_, i) => <span key={`b${i}`} />)}
                {Array.from({ length: total }, (_, i) => {
                  const v = isoDay(vy, vm, i + 1)
                  return <button type="button" key={v} disabled={off(v, 10)} aria-pressed={day === v} className={`df-cell${day === v ? ' on' : ''}${v === todayIso() ? ' today' : ''}`} onClick={() => (type === 'date' ? apply(v) : setDay(v))}>{i + 1}</button>
                })}
              </div>
            </>
          )}
          {hasTime && (
            <div className="df-time" role="group" aria-label="Time">
              <div className="df-col" role="listbox" aria-label="Hour">{Array.from({ length: 12 }, (_, i) => i + 1).map((h) => { const sel = (h24 % 12 || 12) === h; return <button type="button" key={h} role="option" aria-selected={sel} className={`df-cell${sel ? ' on' : ''}`} onClick={() => setHM((h % 12) + (h24 >= 12 ? 12 : 0), mins)}>{h}</button> })}</div>
              <div className="df-col" role="listbox" aria-label="Minute">{Array.from({ length: 60 }, (_, i) => i).map((m) => <button type="button" key={m} role="option" aria-selected={mins === m} className={`df-cell${mins === m ? ' on' : ''}`} onClick={() => setHM(h24, m)}>{pad(m)}</button>)}</div>
              <div className="df-col short" role="listbox" aria-label="AM or PM">{(['AM', 'PM'] as const).map((p) => { const sel = (h24 < 12 ? 'AM' : 'PM') === p; return <button type="button" key={p} role="option" aria-selected={sel} className={`df-cell${sel ? ' on' : ''}`} onClick={() => setHM((h24 % 12) + (p === 'PM' ? 12 : 0), mins)}>{p}</button> })}</div>
            </div>
          )}
          {type !== 'date' && type !== 'month' && <button type="button" className="btn block" style={{ marginTop: 14 }} onClick={() => apply(type === 'time' ? time : `${day}T${time}`)}>Done</button>}
          {type === 'date' && !off(todayIso(), 10) && <button type="button" className="link" style={{ display: 'block', margin: '10px auto 0', padding: '6px 10px' }} onClick={() => apply(todayIso())}>Today</button>}
        </div>
      </Sheet>, document.body)}
    </>
  )
}
