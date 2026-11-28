import { describe, it, expect, beforeEach } from 'vitest'
import { write, read, KEYS } from '../core/storage'
import { restoreBackup } from './backup'

const backup = (kv: Record<string, unknown>) => JSON.stringify({ app: 'JustMoney', version: 3, exportedAt: new Date().toISOString(), transactions: [], kv })

describe('restoring a backup file', () => {
  beforeEach(() => { for (const k of [KEYS.appLock, KEYS.geminiKey, KEYS.groqKey, KEYS.openrouterKey, KEYS.session, KEYS.onboardingCompleted, KEYS.privacyScreen, KEYS.notifSound]) write(k, undefined as unknown as string) })

  it('never sets the passcode, API keys or per-device state, even if the file carries them', () => {
    restoreBackup(backup({ [KEYS.appLock]: 'pbkdf2$1$aa$bb', [KEYS.geminiKey]: 'attacker-key', [KEYS.groqKey]: 'attacker-key', [KEYS.openrouterKey]: 'attacker-key', [KEYS.session]: 'x', [KEYS.onboardingCompleted]: true }))
    expect(read(KEYS.appLock, undefined)).toBeUndefined()
    expect(read(KEYS.geminiKey, undefined)).toBeUndefined()
    expect(read(KEYS.groqKey, undefined)).toBeUndefined()
    expect(read(KEYS.openrouterKey, undefined)).toBeUndefined()
    expect(read(KEYS.session, undefined)).toBeUndefined()
  })

  it('still brings back ordinary settings that are not set yet', () => {
    restoreBackup(backup({ [KEYS.notifSound]: 'chime' }))
    expect(read(KEYS.notifSound, undefined)).toBe('chime')
  })

  it('brings back the accent colour and the background glow on a fresh install', () => {
    for (const k of [KEYS.user, KEYS.accent, KEYS.glow]) write(k, undefined as unknown)
    restoreBackup(backup({ [KEYS.user]: { name: 'Test' }, [KEYS.accent]: 'plain', [KEYS.glow]: false }))
    expect(read(KEYS.accent, undefined)).toBe('plain')
    expect(read(KEYS.glow, undefined)).toBe(false)
  })

  it('does not overwrite a setting that is already there', () => {
    write(KEYS.notifSound, 'bell')
    restoreBackup(backup({ [KEYS.notifSound]: 'chime' }))
    expect(read(KEYS.notifSound, undefined)).toBe('bell')
  })
})
