import { lazy, Suspense } from 'react'
import type { EditorProps } from './EditorCore'

const EditorCore = lazy(() => import('./EditorCore'))

export function Editor(props: EditorProps) {
  return (
    <Suspense fallback={<div className="h-full w-full" />}>
      <EditorCore {...props} />
    </Suspense>
  )
}
