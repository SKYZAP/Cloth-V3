import { useState } from 'react'
import { FilePlus, FolderPlus } from '@phosphor-icons/react'
import type { Collection } from '@shared/types'
import { api } from '@/lib/api'
import { attempt, useApp } from '@/lib/store'
import { Button, Field, Input, Modal, Select } from '@/components/ui'

export function AddFiles({ collections, onClose, onAdded }: { collections: Collection[]; onClose(): void; onAdded(id: string): void }) {
  const [target, setTarget] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState<'files' | 'folder' | null>(null)
  const pick = async (directory: boolean) => {
    const paths = await attempt(() => api.app.pickPaths({ directory, multiple: true, title: directory ? 'Folders to add' : 'Files to add' }))
    if (!paths?.length) return
    setBusy(directory ? 'folder' : 'files')
    const id = await attempt(async () => {
      const fallback = directory ? paths[0].split(/[\\/]/).filter(Boolean).pop() : undefined
      const into = target || (await api.rag.createCollection({ name: name.trim() || fallback || 'My files', description: '', embedding: useApp.getState().settings?.embeddingModel ?? null })).id
      await api.rag.ingestPaths(into, paths)
      return into
    })
    await useApp.getState().loadCollections()
    setBusy(null)
    if (!id) return
    onClose()
    onAdded(id)
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Add files or a folder"
      footer={
        <>
          <Button variant="ghost" disabled={!!busy} onClick={onClose}>
            Cancel
          </Button>
          <Button icon={<FilePlus size={14} />} loading={busy === 'files'} disabled={!!busy && busy !== 'files'} onClick={() => void pick(false)}>
            Choose files
          </Button>
          <Button variant="primary" icon={<FolderPlus size={14} />} loading={busy === 'folder'} disabled={!!busy && busy !== 'folder'} onClick={() => void pick(true)}>
            Choose a folder
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <p className="text-ui text-muted">Markdown, text, code, PDF, Word and web pages. Your files stay where they are.</p>
        {collections.length > 0 && (
          <Field label="Add to">
            <Select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">A new collection</option>
              {collections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {!target && (
          <Field label="Name" hint="Leave empty to use the folder’s name.">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
      </div>
    </Modal>
  )
}
