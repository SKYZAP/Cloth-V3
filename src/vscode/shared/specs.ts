import { SPECS_PATH } from '@shared/spec-doc'

export type SpecDoc = 'spec' | 'mockup' | 'built' | 'proof'

export const SPEC_DOCS: Record<SpecDoc, { file: string; name: string }> = {
  spec: { file: 'spec.md', name: 'Spec' },
  mockup: { file: 'mockup.html', name: 'Screens' },
  built: { file: 'as-built.md', name: 'How it works' },
  proof: { file: 'proof.md', name: 'Proof' }
}

export interface SpecDocs {
  title: string | null
  leftOut: string[]
  docs: SpecDoc[]
}

export function specFolder(slug: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error('That isn’t the name of a spec')
  return `${SPECS_PATH}/${slug}`
}

export const specFile = (path: string): string | null => /^(?:\/|[a-z]:\/).*\/specs\/([^/]+(?:\/.+|\.md))$/i.exec(path.replaceAll('\\', '/'))?.[1] ?? null

export const docsIn = (files: { name: string; dir: boolean }[]): SpecDoc[] => (Object.keys(SPEC_DOCS) as SpecDoc[]).filter((d) => files.some((f) => !f.dir && f.name === SPEC_DOCS[d].file))
