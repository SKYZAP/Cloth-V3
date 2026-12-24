import { useState } from 'react'
import clsx from 'clsx'
import { FolderOpen, X } from '@phosphor-icons/react'
import type { SwatchServerStatus } from '@shared/swatches'
import type { CertificateInfo, NetworkCheck, Settings } from '@shared/types'
import { api, useEvent } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { useApp } from '@/lib/store'
import { NetworkFix, NetworkPill, networkSummary } from '@/components/NetworkTrust'
import { Button, Input, Switch } from '@/components/ui'
import { Group, NumberInput, Row } from './parts'

export function SwatchSettings({ settings }: { settings: Settings }) {
  const update = useApp((s) => s.updateSettings)
  const [status, setStatus] = useState<SwatchServerStatus | null>(null)
  useSyncEffect(() => {
    void api.swatches.status().then(setStatus, () => undefined)
  }, [])
  useEvent('swatches', (e) => e.type === 'status' && setStatus(e.status))
  return (
    <Group
      note={
        status?.error ? (
          <span className="text-danger-hi">{status.error.replace(/ Pick another in Settings › Swatches\.$/, ' Pick another port above.')}</span>
        ) : status?.running ? (
          <span>
            Running on port <span className="font-mono tabular-nums text-muted">{status.port}</span>
            {status.network ? ', open to devices on your network.' : ', on this computer only.'}
          </span>
        ) : status ? (
          'Not running.'
        ) : undefined
      }
    >
      <Row label="Share on your network" track="swatchNetwork" hint="Phones and computers on the same network can open swatch links. Each link has its own key, so only people you send one to can open it.">
        <Switch checked={settings.swatchNetwork} onChange={(swatchNetwork) => void update({ swatchNetwork })} />
      </Row>
      <Row label="Port" track="swatchPort" hint="Change it if another app, or another copy of Cloth, already uses this port. Links made before stop working on the old port.">
        <NumberInput value={settings.swatchPort} min={1024} max={65535} onCommit={(swatchPort) => void update({ swatchPort })} />
      </Row>
    </Group>
  )
}

const settingsStoreName = () => (/Mac/i.test(navigator.platform) ? 'the macOS Keychain' : /Win/i.test(navigator.platform) ? 'Windows' : 'the system certificates')

export function NetworkSection({ settings }: { settings: Settings }) {
  const update = useApp((s) => s.updateSettings)
  const [path, setPath] = useState(settings.webCaCertPath)
  const [info, setInfo] = useState<CertificateInfo | null>(null)
  useSyncEffect(() => setPath(settings.webCaCertPath), [settings.webCaCertPath])
  useSyncEffect(() => {
    const p = settings.webCaCertPath.trim()
    if (!p) return setInfo(null)
    void api.app.certificateInfo(p).then(setInfo, () => setInfo(null))
  }, [settings.webCaCertPath])
  const save = (next: string) => next.trim() !== settings.webCaCertPath && void update({ webCaCertPath: next.trim() })
  const pick = async () => {
    const [file] = await api.app.pickPaths({ title: 'Choose a certificate (PEM)', filters: [{ name: 'Certificates', extensions: ['pem', 'crt', 'cer'] }, { name: 'All files', extensions: ['*'] }] })
    if (file) {
      setPath(file)
      save(file)
    }
  }
  const expired = info && !('error' in info) && info.validTo < Date.now()
  const [check, setCheck] = useState<NetworkCheck | null>(null)
  const [checking, setChecking] = useState(false)
  const runCheck = async () => {
    setChecking(true)
    try {
      setCheck(await api.network.check())
    } finally {
      setChecking(false)
    }
  }
  return (
    <>
    <Group title="Connection">
      <Row
        label="Check the connection"
        hint={check ? networkSummary(check) : `Connects to a few sites and says whether HTTPS on this network is inspected, and by whom. Certificates in ${settingsStoreName()} are always trusted.`}
      >
        <div className="flex items-center gap-2">
          {check && <NetworkPill check={check} />}
          <Button size="sm" variant="outline" loading={checking} onClick={() => void runCheck()}>
            {check ? 'Check again' : 'Check'}
          </Button>
        </div>
      </Row>
      {check?.state === 'untrusted' && (
        <div className="px-3 pb-3">
          <NetworkFix check={check} onChecked={setCheck} />
        </div>
      )}
    </Group>
    <Group
      title="Certificates"
      note="Applies straight away. Programs that were already running when you changed it, like an open terminal or a running MCP server, use it once they start again."
    >
      <Row
        label="Extra certificate"
        stacked
        hint={`Needed when your network re-signs HTTPS with a certificate that isn’t in ${settingsStoreName()}: a certificate authority (PEM) Cloth trusts on top of the computer’s own. Used for model providers, web search and web_fetch, MCP servers, the skills registry, updates, and the programs Cloth starts (the shell tool, terminals, npx and uvx).`}
      >
        <div className="flex gap-1.5">
          <Input className="font-mono text-caption" placeholder="None: only what this computer trusts" aria-label="Certificate file" value={path} onChange={(e) => setPath(e.target.value)} onBlur={() => save(path)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
          <Button size="sm" variant="outline" onClick={() => void pick()}>
            <FolderOpen size={14} /> Choose…
          </Button>
          {settings.webCaCertPath && (
            <Button size="sm" variant="ghost" onClick={() => (setPath(''), save(''))} aria-label="Remove the certificate">
              <X size={14} />
            </Button>
          )}
        </div>
        {info &&
          ('error' in info ? (
            <div role="alert" className="text-caption text-danger-hi">
              {info.error} Cloth keeps using only what this computer trusts.
            </div>
          ) : (
            <div className={clsx('text-caption', expired ? 'text-danger-hi' : 'text-dim')}>
              {info.subject}
              {info.issuer !== info.subject ? `, issued by ${info.issuer}` : ''} · {expired ? 'expired' : 'valid until'} {new Date(info.validTo).toLocaleDateString()}
              {info.count > 1 ? ` · ${info.count} certificates in the file` : ''}
              {!info.ca ? ' · not marked as a certificate authority, so it may not be the one your network uses' : ''}
            </div>
          ))}
      </Row>
    </Group>
    </>
  )
}
