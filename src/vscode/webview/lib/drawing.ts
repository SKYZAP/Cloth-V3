import { useEffect, useRef, useState, type RefObject } from 'react'
import { mount, type Mounted } from 'pele'

export function useDrawing(source: string): { host: RefObject<HTMLSpanElement | null>; drawn: boolean } {
  const host = useRef<HTMLSpanElement>(null)
  const mounted = useRef<Mounted | null>(null)
  const [drawn, setDrawn] = useState(false)
  useEffect(() => {
    if (!host.current) return
    const options = { images: false, links: false, zoom: false, onRender: () => setDrawn(true), onError: () => setDrawn(false) }
    if (mounted.current) mounted.current.update(source, options)
    else mounted.current = mount(host.current, source, options)
    if (mounted.current.error) setDrawn(false)
  }, [source])
  useEffect(
    () => () => {
      mounted.current?.destroy()
      mounted.current = null
    },
    []
  )
  return { host, drawn }
}
