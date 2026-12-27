import { ArrowUpRight } from '@phosphor-icons/react'
import type { Settings } from '@shared/types'
import { useApp } from '@/lib/store'
import { ModelPicker } from '@/components/ModelPicker'
import { Button } from '@/components/ui'
import { MoneyInput, Row, TextInput, useSettings, WIDE } from './parts'

export function DefaultModelRow() {
  const [s, update] = useSettings()
  return (
    <Row id="defaultModel">
      <ModelPicker className={WIDE} value={s.defaultModel} onChange={(defaultModel) => update({ defaultModel })} allowNone noneLabel="None" />
    </Row>
  )
}

export function ImageModelRow() {
  const [s, update] = useSettings()
  return (
    <Row id="imageModel">
      <ModelPicker className={WIDE} kind="image" value={s.imageModel} onChange={(imageModel) => update({ imageModel })} allowNone noneLabel="Picked for you" />
    </Row>
  )
}

export function EmbeddingModelRow() {
  const [s, update] = useSettings()
  return (
    <Row id="embeddingModel">
      <ModelPicker className={WIDE} kind="embedding" value={s.embeddingModel} onChange={(embeddingModel) => update({ embeddingModel })} allowNone noneLabel="Keywords only" />
    </Row>
  )
}

const limits = (s: Settings) => s.spendGuardrails ?? { dailyLimitUsd: null, runLimitUsd: null }

export function DailyLimitRow() {
  const [s, update] = useSettings()
  return (
    <Row id="dailyLimit">
      <MoneyInput value={limits(s).dailyLimitUsd} onCommit={(dailyLimitUsd) => update({ spendGuardrails: { ...limits(s), dailyLimitUsd } })} />
    </Row>
  )
}

export function RunLimitRow() {
  const [s, update] = useSettings()
  return (
    <Row id="runLimit">
      <MoneyInput value={limits(s).runLimitUsd} onCommit={(runLimitUsd) => update({ spendGuardrails: { ...limits(s), runLimitUsd } })} />
    </Row>
  )
}

export function UsageRow() {
  return (
    <Row id="usage">
      <Button size="sm" trailingIcon={<ArrowUpRight size={13} aria-hidden="true" />} onClick={() => useApp.getState().setPage('dashboard')}>
        Open Usage
      </Button>
    </Row>
  )
}

export function HfTokenRow() {
  const [s, update] = useSettings()
  return (
    <Row id="hfToken">
      <TextInput secret placeholder="hf_…" value={s.hfToken ?? ''} onCommit={(hfToken) => update({ hfToken })} />
    </Row>
  )
}

const toolkit = (s: Settings) => s.toolkit3d ?? { local3dUrl: '', localAudioUrl: '' }

export function Local3dRow() {
  const [s, update] = useSettings()
  return (
    <Row id="local3d">
      <TextInput placeholder="http://…" value={toolkit(s).local3dUrl} onCommit={(local3dUrl) => update({ toolkit3d: { ...toolkit(s), local3dUrl } })} />
    </Row>
  )
}

export function LocalAudioRow() {
  const [s, update] = useSettings()
  return (
    <Row id="localAudio">
      <TextInput placeholder="http://…" value={toolkit(s).localAudioUrl} onCommit={(localAudioUrl) => update({ toolkit3d: { ...toolkit(s), localAudioUrl } })} />
    </Row>
  )
}
