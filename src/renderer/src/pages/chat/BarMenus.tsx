import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import clsx from 'clsx'
import { At, ChatCircle, Check, FileText, FolderSimple, Lightning, ListBullets, ListChecks, LockSimple, Paperclip, Shield, ShieldCheck, Sparkle, UsersThree, type Icon } from '@phosphor-icons/react'
import { isMobile } from '@/lib/platform'
import { ACCESS_LEVELS, MENU_MODES, type Access, type ChatMode } from '@/lib/permissions'
import { Switch } from '@/components/ui'

export const MODE_ICON: Record<ChatMode, Icon> = { chat: ChatCircle, plan: ListBullets, spec: ListChecks, openspec: FileText, squads: UsersThree }
export const ACCESS_ICON: Record<Access, Icon> = { auto: Lightning, manual: Shield }
export const ACCESS_SHIELD: Record<Access, Icon> = { auto: ShieldCheck, manual: Shield }

export function MenuList({ children, label }: { children: ReactNode; label?: string }) {
  const list = useRef<HTMLDivElement>(null)
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = [...(list.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)') ?? [])]
    if (!items.length) return
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1) + items.length) % items.length]?.focus()
  }
  return (
    <div ref={list} role={label ? 'menu' : undefined} aria-label={label} onKeyDown={onKey} className="flex flex-col overflow-y-auto p-1.5">
      {children}
    </div>
  )
}

export function MenuRow({ icon: I, iconTone = 'text-muted', name, sub, side, checked, disabled, autoFocus, onClick }: { icon: Icon; iconTone?: string; name: string; sub?: ReactNode; side?: ReactNode; checked?: boolean; disabled?: boolean; autoFocus?: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked}
      disabled={disabled}
      autoFocus={autoFocus && !isMobile}
      onClick={onClick}
      className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left outline-none transition-colors hover:bg-tint/[0.06] focus-visible:bg-tint/[0.06] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-crimson-line disabled:opacity-50 disabled:hover:bg-transparent"
    >
      <I size={16} className={clsx('shrink-0', iconTone)} />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-ui font-medium text-fg">{name}</span>
        {sub && <span className="text-caption text-dim">{sub}</span>}
      </span>
      {side && <span className="shrink-0 text-caption text-dim">{side}</span>}
      {checked !== undefined && <Check size={14} weight="bold" className={clsx('shrink-0 text-ok', !checked && 'invisible')} />}
    </button>
  )
}

export const MenuLine = () => <div role="separator" className="mx-2 my-1 border-t border-line" />

export function PlusMenu({ folder, hasFolder, onFiles, onFolder, onSkills, onAgents }: { folder: string | null; hasFolder: boolean; onFiles(): void; onFolder(): void; onSkills(): void; onAgents(): void }) {
  return (
    <MenuList>
      <MenuRow icon={Paperclip} name="Files and images" sub={isMobile ? undefined : 'Or drop them on the chat'} autoFocus onClick={onFiles} />
      <MenuRow icon={FolderSimple} name="Folder" sub={hasFolder ? `Working in ${folder}` : 'No folder yet'} side={hasFolder ? 'Change' : 'Choose'} onClick={onFolder} />
      <MenuLine />
      <MenuRow icon={Sparkle} name="Skills and commands" sub="Code review, OpenSpec, squads" side={<span className="font-mono">/</span>} onClick={onSkills} />
      <MenuRow icon={At} name="Agents" sub="Ask a helper with one job" side={<span className="font-mono">@</span>} onClick={onAgents} />
    </MenuList>
  )
}

export function ModeMenu({ value, hasFolder, stage, onPick, onDocs }: { value: ChatMode; hasFolder: boolean; stage: string | null; onPick(m: ChatMode): void; onDocs(): void }) {
  return (
    <MenuList>
      {MENU_MODES.map((m) => {
        const noFolder = m.id === 'spec' && !hasFolder && value !== 'spec'
        return (
          <MenuRow
            key={m.id}
            icon={MODE_ICON[m.id]}
            name={m.name}
            sub={noFolder ? 'Choose a folder for this chat first' : m.sub}
            checked={m.id === value}
            disabled={noFolder}
            autoFocus={m.id === value || (m.id === 'chat' && !MENU_MODES.some((x) => x.id === value))}
            onClick={() => onPick(m.id)}
          />
        )
      })}
      {stage && (
        <>
          <MenuLine />
          <MenuRow icon={FileText} name="Show the documents" sub={`Now at: ${stage}. Picking Chat or Plan leaves; the documents stay`} onClick={onDocs} />
        </>
      )}
      {!isMobile && <p className="px-2.5 pb-1 pt-1.5 text-caption text-dim">Shift+Tab switches Chat and Plan</p>}
    </MenuList>
  )
}

export function PermissionsMenu({ value, planning, privateChat, running, onPick, onPrivate }: { value: Access; planning: boolean; privateChat: boolean; running: boolean; onPick(a: Access): void; onPrivate(on: boolean): void }) {
  return (
    <MenuList>
      {ACCESS_LEVELS.map((m) => (
        <MenuRow key={m.id} icon={ACCESS_ICON[m.id]} iconTone={m.id === 'auto' ? 'text-ok' : 'text-muted'} name={m.name} sub={m.sub} checked={m.id === value} autoFocus={m.id === value} onClick={() => onPick(m.id)} />
      ))}
      {planning && <p className="px-2.5 pb-1 text-caption text-dim">Plan mode only looks. This applies once you approve a plan.</p>}
      <MenuLine />
      <div className="flex min-h-11 items-center gap-2.5 px-2.5 py-1.5">
        <LockSimple size={16} className="shrink-0 text-muted" />
        <span className="grid min-w-0 flex-1">
          <span className="text-ui font-medium text-fg">Private chat</span>
          <span className="text-caption text-dim">{running ? 'Wait for this reply to finish to change it' : 'Local models only. Web tools and connected apps are off. Commands can still go online'}</span>
        </span>
        <Switch checked={privateChat} disabled={running} onChange={onPrivate} ariaLabel="Private chat" />
      </div>
    </MenuList>
  )
}
