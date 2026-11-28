// Ties each form label to its field, so a screen reader announces "Description, edit text" and tapping the label focuses the field.
// The forms write `<div class="field"><label>Name</label><input/></div>` without `for`, so it is done once here for all of them.
let n = 0

function link() {
  document.querySelectorAll<HTMLLabelElement>('.field > label:not([for])').forEach((l) => {
    if (l.querySelector('input,textarea,button')) return
    const c = l.parentElement?.querySelector<HTMLElement>('input:not([type=checkbox]):not([type=radio]),textarea')
    if (!c || c.getAttribute('aria-label') || c.getAttribute('aria-labelledby')) return
    if (!c.id) c.id = `lbl-${++n}`
    l.htmlFor = c.id
  })
}

/** Keeps labels linked as screens and sheets open. Returns a function that stops it. */
export function watchLabels() {
  let queued = false
  const run = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; link() }) }
  const obs = new MutationObserver(run)
  obs.observe(document.body, { childList: true, subtree: true })
  run()
  return () => obs.disconnect()
}
