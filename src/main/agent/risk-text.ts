import type { ApprovalRisk } from '@shared/types'

export const RISK = {
  deleteOutside: "Deletes files outside the chat's folder",
  moveOutside: "Moves files outside the chat's folder",
  writeOutside: "Writes outside the chat's folder",
  deleteBroad: (p: string) => `Recursively deletes a broad path (${p})`,
  deleteFolder: "Deletes everything in the chat's folder",
  commit: 'Commits to git',
  push: 'Pushes to a remote',
  forcePush: 'Force-pushes to a remote',
  publish: 'Publishes a package',
  publishChange: 'Changes a published package',
  publishImage: 'Pushes an image to a registry',
  github: 'Changes something on GitHub',
  resetHard: 'Discards uncommitted changes (git reset --hard)',
  clean: 'Deletes untracked files (git clean)',
  discard: 'Discards uncommitted changes',
  gitGlobal: 'Changes global git settings',
  install: 'Installs packages',
  installGlobal: 'Installs packages globally',
  download: 'Downloads from the network',
  runDownload: 'Runs a script downloaded from the network',
  elevated: 'Runs with administrator rights',
  shutdown: 'Shuts down or restarts the computer',
  disk: 'Changes disks or partitions',
  registry: 'Changes the registry',
  system: 'Changes system or global settings',
  cloth: "Changes Cloth's setup for every chat"
} as const

export interface RiskReason {
  why: string
  part?: string
}

type Text = Pick<ApprovalRisk, 'title' | 'detail' | 'serious'>
type Known = Exclude<keyof typeof RISK, 'deleteBroad'>

const NO_UNDO = 'Undo in Cloth won’t reverse this'

const TEXT: Record<Known, Text> = {
  deleteOutside: { title: 'Deletes files outside this folder', detail: 'Undo in Cloth won’t bring them back', serious: true },
  moveOutside: { title: 'Moves files outside this folder', detail: 'Undo in Cloth won’t move them back' },
  writeOutside: { title: 'Writes outside this folder', detail: 'It changes files that aren’t part of this chat’s folder' },
  deleteFolder: { title: 'Deletes everything in this folder', detail: 'Undo in Cloth won’t bring it back', serious: true },
  commit: { title: 'Commits to git', detail: 'It adds a commit to the current branch' },
  push: { title: 'Publishes your commits', detail: `Others can see them. ${NO_UNDO}`, serious: true },
  forcePush: { title: 'Overwrites or deletes published work', detail: `Commits on the remote can be lost. ${NO_UNDO}`, serious: true },
  publish: { title: 'Publishes a package', detail: `Others can download it. ${NO_UNDO}`, serious: true },
  publishChange: { title: 'Changes a published package', detail: `It affects everyone who uses it. ${NO_UNDO}`, serious: true },
  publishImage: { title: 'Publishes a container image', detail: `Others with access can download it. ${NO_UNDO}`, serious: true },
  github: { title: 'Changes something on GitHub', detail: `Others can see it. ${NO_UNDO}`, serious: true },
  resetHard: { title: 'Throws away uncommitted changes', detail: 'Edits you haven’t committed can be lost for good', serious: true },
  clean: { title: 'Deletes files git doesn’t track', detail: 'They aren’t in any commit, so git can’t restore them', serious: true },
  discard: { title: 'Throws away uncommitted changes', detail: 'Edits you haven’t committed can be lost for good', serious: true },
  gitGlobal: { title: 'Changes git settings for every project', detail: 'It affects all your repositories, not only this folder' },
  install: { title: 'Installs packages', detail: 'Downloads code that can run its own setup scripts' },
  installGlobal: { title: 'Installs packages for the whole computer', detail: 'Downloads code that can run its own setup scripts, not only for this folder' },
  download: { title: 'Connects to the internet', detail: 'The site receives what the command sends, and can send files back' },
  runDownload: { title: 'Runs a script from the internet', detail: 'The script can do anything you can do on this computer', serious: true },
  elevated: { title: 'Runs as administrator', detail: 'It can change any file or setting on this computer', serious: true },
  shutdown: { title: 'Shuts down or restarts this computer', detail: 'Unsaved work in other apps can be lost', serious: true },
  disk: { title: 'Changes disks or partitions', detail: 'It can erase everything on a drive', serious: true },
  registry: { title: 'Changes the Windows registry', detail: 'It affects Windows and other apps' },
  system: { title: 'Changes system settings', detail: 'It affects this computer, not only this folder' },
  cloth: { title: 'Changes Cloth’s own setup', detail: 'It affects every chat, not only this one' }
}

const BROAD = /^Recursively deletes a broad path \((.*)\)$/s
const slug = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
const keyOf = (why: string) => (Object.keys(TEXT) as Known[]).find((k) => RISK[k] === why)

export function riskId(why: string): string {
  if (BROAD.test(why)) return 'delete-broad'
  const key = keyOf(why)
  return key ? slug(key) : 'other'
}

function textOf(why: string): Text {
  const broad = BROAD.exec(why)
  if (broad) return { title: 'Deletes a whole folder and everything in it', detail: `${broad[1]}. Undo in Cloth won’t bring it back`, serious: true }
  const key = keyOf(why)
  return key ? TEXT[key] : { title: why, detail: '' }
}

const PART_MAX = 300
const clip = (s: string) => (s.length > PART_MAX ? `${s.slice(0, PART_MAX)}…` : s)

export function describeRisks(reasons: RiskReason[]): ApprovalRisk[] {
  const out = new Map<string, ApprovalRisk>()
  for (const { why, part } of reasons) {
    const id = riskId(why)
    const text = textOf(why)
    const key = id === 'other' ? why : id
    const known = out.get(key)
    const commands = [...new Set([...(known?.commands ?? []), ...(part ? [clip(part)] : [])])]
    const detail = !known ? text.detail : id === 'delete-broad' && known.detail !== text.detail ? `${known.detail}. Also ${text.detail}` : known.detail
    out.set(key, { ...text, id: known?.id ?? (id === 'other' ? `other-${out.size + 1}` : id), detail, ...(commands.length ? { commands } : {}) })
  }
  return [...out.values()]
}
