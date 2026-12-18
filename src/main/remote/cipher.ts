import { createCipheriv, createDecipheriv, hkdfSync } from 'node:crypto'
import { SESSION_INFO, sessionSalt, type SessionCipher } from '@shared/remote'

const TAG = 16

export function nodeSessionCipher(deviceKey: Uint8Array, challenge: Uint8Array, clientNonce: Uint8Array): SessionCipher {
  const key = Buffer.from(hkdfSync('sha256', deviceKey, sessionSalt(challenge, clientNonce), SESSION_INFO, 32))
  return {
    encrypt: async (iv, plain) => {
      const c = createCipheriv('aes-256-gcm', key, iv)
      return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()])
    },
    decrypt: async (iv, sealed) => {
      if (sealed.length < TAG) throw new Error('Frame too short')
      const d = createDecipheriv('aes-256-gcm', key, iv)
      d.setAuthTag(sealed.subarray(sealed.length - TAG))
      return Buffer.concat([d.update(sealed.subarray(0, sealed.length - TAG)), d.final()])
    }
  }
}
