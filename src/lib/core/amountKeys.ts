// "10k" and "1.5L" in every amount box: the text is expanded before the box's own handler sees it (that handler keeps digits only).
import { expandAmount } from './format'

const digits = (s: string) => s.replace(/\D/g, '')
/** Number boxes that do not hold money. */
const NOT_MONEY = /%|percent|\brate\b|\bmonths\b|\bdays?\b|\bage\b|units|grams|shares|digits/i

export function installAmountKeys() {
  // what was typed so far: a whole-rupee box drops the "." of "1.5k" at once, and would otherwise make it 15,000
  let typed: { el: HTMLInputElement; raw: string } | null = null
  document.addEventListener('input', (e) => {
    const el = e.target
    if (!(el instanceof HTMLInputElement) || !/^(?:decimal|numeric)$/.test(el.inputMode) || el.type === 'password' || el.maxLength > 0) return
    if (NOT_MONEY.test(`${el.placeholder} ${el.ariaLabel ?? ''}`)) return
    const data = (e as InputEvent).data ?? ''
    const before = el.value.slice(0, el.value.length - data.length)
    const raw = data && typed?.el === el && el.value.endsWith(data) && digits(before) === digits(typed.raw) ? typed.raw + data : el.value
    typed = { el, raw }
    if (!/[a-z]\s*$/i.test(raw)) return
    const value = expandAmount(raw)
    if (!(value > 0)) return
    typed = null
    // the prototype's setter, so React still sees a change and runs onChange
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, String(value))
  }, true)
}
