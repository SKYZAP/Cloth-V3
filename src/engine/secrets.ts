import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { Secrets } from '../main/core/context'

const NONCE = 12
const TAG = 16

export function keySecrets(key: Uint8Array): Secrets {
  return {
    encrypt: (plain) => {
      const nonce = randomBytes(NONCE)
      const c = createCipheriv('aes-256-gcm', key, nonce)
      return Buffer.concat([nonce, c.update(plain, 'utf8'), c.final(), c.getAuthTag()])
    },
    decrypt: (data) => {
      try {
        const sealed = Buffer.from(data)
        const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, NONCE), { authTagLength: TAG })
        d.setAuthTag(sealed.subarray(sealed.length - TAG))
        return Buffer.concat([d.update(sealed.subarray(NONCE, sealed.length - TAG)), d.final()]).toString('utf8')
      } catch {
        throw new Error('VS Code no longer has the password for this saved key. Enter the key again.')
      }
    }
  }
}
