import { useState } from 'react'
import type { Settings } from '@shared/types'
import { useSyncEffect } from '@/lib/hooks'
import { Input } from '@/components/ui'
import { Group, Row } from '../Settings'

export function Toolkit3dGroup({ settings, onUpdate }: { settings: Settings; onUpdate(patch: Partial<Settings>): Promise<void> }) {
  const t = settings.toolkit3d ?? { local3dUrl: '', localAudioUrl: '' }
  const [url3d, setUrl3d] = useState(t.local3dUrl)
  const [urlAudio, setUrlAudio] = useState(t.localAudioUrl)
  const [token, setToken] = useState(settings.hfToken ?? '')

  useSyncEffect(() => {
    setUrl3d(t.local3dUrl)
    setUrlAudio(t.localAudioUrl)
    setToken(settings.hfToken ?? '')
  }, [t.local3dUrl, t.localAudioUrl, settings.hfToken])

  const commitUrl = (field: 'local3dUrl' | 'localAudioUrl', raw: string) => {
    const val = raw.trim()
    if (field === 'local3dUrl') setUrl3d(val)
    else setUrlAudio(val)
    if (t[field] !== val) void onUpdate({ toolkit3d: { ...t, [field]: val } })
  }

  const commitToken = () => {
    const val = token.trim()
    setToken(val)
    if ((settings.hfToken ?? '') !== val) void onUpdate({ hfToken: val })
  }

  return (
    <Group title="3D & audio toolkit">
      <Row
        label="Local 3D model endpoint"
        stacked
        hint="Optional Gradio or HTTP server URL for local image-to-3D (e.g. trellis-mac or Hunyuan3D-Swift)."
      >
        <Input
          className="font-mono text-caption"
          placeholder="Default: free Hugging Face Spaces (TRELLIS.2)"
          aria-label="Local 3D model endpoint"
          value={url3d}
          onChange={(e) => setUrl3d(e.target.value)}
          onBlur={() => commitUrl('local3dUrl', url3d)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </Row>
      <Row
        label="Local audio endpoint"
        stacked
        hint="Optional Gradio or HTTP server URL for local SFX or music generation."
      >
        <Input
          className="font-mono text-caption"
          placeholder="Default: free Hugging Face Spaces (MMAudio / ACE-Step)"
          aria-label="Local audio endpoint"
          value={urlAudio}
          onChange={(e) => setUrlAudio(e.target.value)}
          onBlur={() => commitUrl('localAudioUrl', urlAudio)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </Row>
      <Row
        label="Hugging Face token"
        stacked
        hint="Optional token for higher ZeroGPU quota on Spaces and downloading gated local models."
      >
        <Input
          type="password"
          className="font-mono text-caption"
          placeholder="Optional (hf_…)"
          aria-label="Hugging Face token"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          onBlur={commitToken}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </Row>
    </Group>
  )
}
