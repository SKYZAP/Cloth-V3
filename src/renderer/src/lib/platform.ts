import { warned } from '@shared/failures'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { api } from './api'

export const isMobile = !!window.cloth.remote
export const buttonsTopRight = !isMobile && window.cloth.platform !== 'darwin'

const wideQuery = window.matchMedia('(min-width: 700px)')
const subscribeWide = (cb: () => void) => {
  wideQuery.addEventListener('change', cb)
  return () => wideQuery.removeEventListener('change', cb)
}

export function useWideMobile(): boolean {
  const wide = useSyncExternalStore(subscribeWide, () => wideQuery.matches)
  return isMobile && wide
}

export function useSideBySide(): boolean {
  const wide = useWideMobile()
  return !isMobile || wide
}

const blobs = new Map<string, Promise<string>>()

export function useImageSrc(id: string | undefined): string | undefined {
  const [src, setSrc] = useState<string | undefined>(() => (id && !isMobile ? `cloth-image://image/${id}` : undefined))
  useEffect(() => {
    if (!id) return setSrc(undefined)
    if (!isMobile) return setSrc(`cloth-image://image/${id}`)
    let live = true
    if (!blobs.has(id)) {
      const p = api.remote.imageData(id).then((img) => {
        if (!img) throw new Error('Image not found')
        const bytes = Uint8Array.from(atob(img.data), (c) => c.charCodeAt(0))
        return URL.createObjectURL(new Blob([bytes], { type: img.mime }))
      })
      p.catch(() => blobs.delete(id))
      blobs.set(id, p)
    }
    blobs
      .get(id)!
      .then((url) => live && setSrc(url))
      .catch(warned('loading an image'))
    return () => {
      live = false
    }
  }, [id])
  return src
}
