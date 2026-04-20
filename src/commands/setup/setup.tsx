import * as React from 'react'
import { Box, Text } from '../../ink.js'
import TextInput from '../../components/TextInput.js'
import { Dialog } from '../../components/design-system/Dialog.js'
import { Select, type OptionWithDescription } from '../../components/CustomSelect/index.js'
import { detectRunningIDEs } from '../../utils/ide.js'
import { THEME_SETTINGS, type ThemeSetting } from '../../utils/theme.js'
import type { LocalJSXCommandCall } from '../../types/command.js'
import {
  collectCandidateModels,
  describeModelForWizard,
  persistSetupSelectionsAtomically,
  validateProviderConnectivity,
  type SetupMcpServer,
  type SetupProvider,
  type SetupSelections,
} from './setupCore.js'
import {
  buildOctoAIProviderName,
  getOctoAIProxyBaseUrl,
  listOctoAIModels,
  parseOctoAIModelSelection,
  type OctoAIModel,
} from '../../utils/octoai.js'

type Step = 2 | 3 | 4 | 5 | 6 | 7
type Mode = 'main' | 'provider-form' | 'mcp-form' | 'octoai-import'

const PROVIDER_PRESETS = [
  { id: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-6' },
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4' },
  { id: 'gemini', label: 'Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-pro' },
  { id: 'github', label: 'GitHub Copilot', baseUrl: 'https://models.github.ai/inference', model: 'github:copilot' },
  { id: 'ollama', label: 'Ollama', baseUrl: 'http://localhost:11434/v1', model: 'llama3.1:8b' },
  { id: 'octoai-import', label: 'Import from OctoAI Hub', baseUrl: '', model: '' },
] as const

import { t, tf } from '../../i18n/index.js'

function renderProviderStatus(status: string | undefined, locale: string): string {
  if (!status) return t('setup.providerPending', locale)
  if (status === 'pass') return t('setup.providerOk', locale)
  if (status.startsWith('fail:')) return tf('setup.providerFail', { message: status.slice('fail:'.length).trim() }, locale)
  return status
}



export function SetupWizard({
  onDone,
}: {
  onDone: (result?: string, options?: { display?: 'skip' | 'system' | 'user' }) => void
}): React.ReactNode {
  const [step, setStep] = React.useState<Step>(2)
  const [mode, setMode] = React.useState<Mode>('main')
  const locale = 'en'
  const [providers, setProviders] = React.useState<SetupProvider[]>([])
  const [providerStatus, setProviderStatus] = React.useState<Record<string, string>>({})
  const [defaultModel, setDefaultModel] = React.useState('')
  const [mcpServers, setMcpServers] = React.useState<SetupMcpServer[]>([])
  const [configureMcp, setConfigureMcp] = React.useState<boolean | null>(null)
  const [detectedIdeChoices, setDetectedIdeChoices] = React.useState<string[]>([])
  const [theme, setTheme] = React.useState<ThemeSetting>('dark')

  const [providerPreset, setProviderPreset] = React.useState<string>(PROVIDER_PRESETS[0]!.id)
  const [providerApiKey, setProviderApiKey] = React.useState<string>('')
  const [providerBaseUrl, setProviderBaseUrl] = React.useState<string>(
    PROVIDER_PRESETS[0]!.baseUrl,
  )
  const [providerModel, setProviderModel] = React.useState<string>(
    PROVIDER_PRESETS[0]!.model,
  )
  const [providerCursor, setProviderCursor] = React.useState(0)
  const [providerFormPhase, setProviderFormPhase] = React.useState<'preset' | 'credentials'>(
    'preset',
  )
  const [octoAIModels, setOctoAIModels] = React.useState<OctoAIModel[] | null>(null)
  const [octoAILoading, setOctoAILoading] = React.useState(false)
  const [octoAISelection, setOctoAISelection] = React.useState('all')
  const [octoAISelectionCursor, setOctoAISelectionCursor] = React.useState(3)
  const [octoAIError, setOctoAIError] = React.useState('')

  const [mcpName, setMcpName] = React.useState('')
  const [mcpUrl, setMcpUrl] = React.useState('')
  const [mcpCursor, setMcpCursor] = React.useState(0)

  const enterCancelGuide = (pendingExit: boolean) =>
    pendingExit
      ? t('common.pressAgainToExit', locale).replace('{key}', 'Ctrl+C')
      : t('setup.enterCancelGuide', locale);

  function localizedProviderPresetLabel(id: string, fallback: string): string {
    if (id === 'octoai-import') {
      return t('setup.octoAITitle', locale)
    }
    return fallback
  }

  React.useEffect(() => {
    if (step !== 5) return
    let cancelled = false
    void (async () => {
      const ideList = await detectRunningIDEs()
      if (!cancelled) setDetectedIdeChoices(ideList)
    })()
    return () => {
      cancelled = true
    }
  }, [step])

  async function loadOctoAIModels(apiKey: string): Promise<void> {
    const token = apiKey.trim()
    if (!token) return
    setOctoAIError('')
    setProviderApiKey(token)
    setOctoAILoading(true)
    try {
      const models = await listOctoAIModels(token)
      setOctoAIModels(models)
      setOctoAISelection('all')
      setOctoAISelectionCursor(3)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      setOctoAIError(detail)
    } finally {
      setOctoAILoading(false)
    }
  }

  function importOctoAIProvidersIntoSetup(): void {
    if (!octoAIModels || octoAIModels.length === 0) return
    const selectedModels = parseOctoAIModelSelection(
      octoAISelection,
      octoAIModels.map(model => model.id),
    )
    if (selectedModels.length === 0) {
      setOctoAIError(t('setup.octoAISelectionError', locale))
      return
    }

    const proxyBaseUrl = getOctoAIProxyBaseUrl()
    const importedProviders = selectedModels.map((model, index) => ({
      id: `octoai-${Date.now()}-${index}`,
      name: buildOctoAIProviderName(model),
      baseUrl: proxyBaseUrl,
      apiKey: providerApiKey.trim(),
      model,
    }))

    setProviders(prev => [...prev, ...importedProviders])
    setProviderStatus(prev => {
      const next = { ...prev }
      for (const provider of importedProviders) {
        next[provider.id] = 'pass'
      }
      return next
    })
    setOctoAIModels(null)
    setOctoAISelection('all')
    setOctoAISelectionCursor(3)
    setProviderApiKey('')
    setOctoAIError('')
    setMode('main')
    setProviderFormPhase('preset')
  }

  const selections: SetupSelections = {
    locale,
    providers,
    defaultModel,
    mcpServers: configureMcp ? mcpServers : [],
    ideIntegrations: detectedIdeChoices,
    theme,
  }

  if (mode === 'provider-form') {
    if (providerFormPhase === 'preset') {
      return (
        <Dialog
          title={t('setup.choosePresetTitle', locale)}
          onCancel={() => setMode('main')}
          inputGuide={(exitState: { pending: boolean }) => enterCancelGuide(exitState.pending)}
        >
          <Box flexDirection="column" gap={1}>
            <Text>{t('setup.choosePresetPrompt', locale)}</Text>
            <Select
              options={PROVIDER_PRESETS.map(p => ({
                value: p.id,
                label: localizedProviderPresetLabel(p.id, p.label),
              }))}
              defaultValue={providerPreset}
              onChange={(value: string) => {
                const preset = PROVIDER_PRESETS.find(p => p.id === value)
                setProviderPreset(value)
                if (preset) {
                  setProviderBaseUrl(preset.baseUrl)
                  setProviderModel(preset.model)
                }
                setProviderApiKey('')
                setProviderCursor(0)
                if (value === 'octoai-import') {
                  setMode('octoai-import')
                  return
                }
                setProviderFormPhase('credentials')
              }}
              onCancel={() => setMode('main')}
            />
          </Box>
        </Dialog>
      )
    }

    const preset = PROVIDER_PRESETS.find(p => p.id === providerPreset) ?? PROVIDER_PRESETS[0]!
    return (
      <Dialog
        title={t('setup.providerCredentialsTitle', locale)}
        onCancel={() => setProviderFormPhase('preset')}
        inputGuide={(exitState: { pending: boolean }) => enterCancelGuide(exitState.pending)}
      >
        <Box flexDirection="column" gap={1}>
          <Text>{localizedProviderPresetLabel(preset.id, preset.label)}</Text>
          <Text>
            {t('setup.endpointLabel', locale)} {providerBaseUrl.trim()}
          </Text>
          <Text>
            {t('setup.modelLabel', locale)} {providerModel.trim() || preset.model}
          </Text>
          <TextInput
            value={providerApiKey}
            onChange={setProviderApiKey}
            onSubmit={async () => {
              const provider: SetupProvider = {
                id: `${preset.id}-${Date.now()}`,
                name: preset.label,
                baseUrl: providerBaseUrl.trim(),
                apiKey: providerApiKey.trim(),
                model: providerModel.trim() || preset.model,
              }
              const check = await validateProviderConnectivity(provider)
              setProviderStatus(prev => ({
                ...prev,
                [provider.id]: check.ok ? 'pass' : `fail: ${check.message}`,
              }))
              setProviders(prev => [...prev, provider])
              setProviderApiKey('')
              setProviderFormPhase('preset')
              setMode('main')
            }}
            placeholder={t('setup.apiKeyPlaceholder', locale)}
            columns={70}
            focus
            showCursor
            cursorOffset={providerCursor}
            onChangeCursorOffset={setProviderCursor}
          />
        </Box>
      </Dialog>
    )
  }

  if (mode === 'octoai-import') {
    const visibleModels = octoAIModels?.slice(0, 20) ?? []
    return (
      <Dialog
        title={t('setup.octoAITitle', locale)}
        onCancel={() => {
          setMode('provider-form')
          setProviderFormPhase('preset')
        }}
        inputGuide={(exitState: { pending: boolean }) => enterCancelGuide(exitState.pending)}
      >
        <Box flexDirection="column" gap={1}>
          {!octoAIModels ? (
            <>
              <Text>{t('setup.octoAIIntro', locale)}</Text>
              <TextInput
                value={providerApiKey}
                onChange={setProviderApiKey}
                onSubmit={value => {
                  void loadOctoAIModels(value)
                }}
                placeholder={t('setup.octoAIKeyPlaceholder', locale)}
                columns={70}
                focus
                showCursor
                cursorOffset={providerCursor}
                onChangeCursorOffset={setProviderCursor}
              />
              {octoAILoading ? <Text>{t('setup.octoAILoading', locale)}</Text> : null}
            </>
          ) : (
            <>
              <Text>{tf('setup.octoAILoaded', { count: octoAIModels.length }, locale)}</Text>
              {visibleModels.map((model, index) => (
                <Text key={model.id}>
                  {index + 1}. {model.id}
                </Text>
              ))}
              {octoAIModels.length > visibleModels.length ? (
                <Text>{tf('setup.octoAIMore', { count: octoAIModels.length - visibleModels.length }, locale)}</Text>
              ) : null}
              <TextInput
                value={octoAISelection}
                onChange={setOctoAISelection}
                onSubmit={() => {
                  importOctoAIProvidersIntoSetup()
                }}
                placeholder={t('setup.octoAISelectionPlaceholder', locale)}
                columns={70}
                focus
                showCursor
                cursorOffset={octoAISelectionCursor}
                onChangeCursorOffset={setOctoAISelectionCursor}
              />
            </>
          )}
          {octoAIError ? <Text color="error">{octoAIError}</Text> : null}
        </Box>
      </Dialog>
    )
  }

  if (mode === 'mcp-form') {
    return (
      <Dialog
        title={t('setup.addMcpTitle', locale)}
        onCancel={() => setMode('main')}
        inputGuide={(exitState: { pending: boolean }) => enterCancelGuide(exitState.pending)}
      >
        <Box flexDirection="column" gap={1}>
          <TextInput
            value={mcpName}
            onChange={setMcpName}
            onSubmit={value => {
              setMcpName(value.trim())
              setMcpCursor(0)
            }}
            placeholder={t('setup.mcpNamePlaceholder', locale)}
            columns={60}
            focus
            showCursor
            cursorOffset={mcpCursor}
            onChangeCursorOffset={setMcpCursor}
          />
          <TextInput
            value={mcpUrl}
            onChange={setMcpUrl}
            onSubmit={value => {
              const name = mcpName.trim()
              const url = value.trim()
              if (!name || !url) return
              setMcpServers(prev => [...prev, { name, url }])
              setMcpName('')
              setMcpUrl('')
              setMcpCursor(0)
              setMode('main')
            }}
            placeholder={t('setup.mcpUrlPlaceholder', locale)}
            columns={60}
            focus
            showCursor
            cursorOffset={mcpCursor}
            onChangeCursorOffset={setMcpCursor}
          />
        </Box>
      </Dialog>
    )
  }



  if (step === 2) {
    return (
      <Dialog
        title={t('setup.step2Title', locale)}
        onCancel={() => onDone(t('setup.cancelled', locale), { display: 'system' })}
        inputGuide={(exitState: { pending: boolean }) => enterCancelGuide(exitState.pending)}
      >
        <Box flexDirection="column" gap={1}>
          <Text>{tf('setup.configuredProviders', { count: providers.length }, locale)}</Text>
          {providers.map(provider => (
            <Text key={provider.id}>
              - {provider.name} ({provider.baseUrl}) [{renderProviderStatus(providerStatus[provider.id], locale)}]
            </Text>
          ))}
          <Select
            options={[
              { value: 'add', label: t('setup.addProvider', locale) },
              { value: 'next', label: t('setup.continueDefaultModel', locale) },
              { value: 'back', label: t('setup.back', locale) },
            ]}
            onChange={(value: string) => {
              if (value === 'add') {
                setProviderFormPhase('preset')
                setMode('provider-form')
              } else if (value === 'next') {
                const candidates = collectCandidateModels(selections)
                setDefaultModel(candidates[0] ?? '')
                setStep(3)
              } else {
                onDone(t('setup.cancelled', locale), { display: 'system' })
              }
            }}
            onCancel={() => onDone(t('setup.cancelled', locale), { display: 'system' })}
          />
        </Box>
      </Dialog>
    )
  }

  if (step === 3) {
    const modelOptions = collectCandidateModels(selections)
    return (
      <Dialog
        title={t('setup.step3Title', locale)}
        onCancel={() => setStep(2)}
        inputGuide={(exitState: { pending: boolean }) => enterCancelGuide(exitState.pending)}
      >
        <Box flexDirection="column" gap={1}>
          {modelOptions.length > 0 ? (
            <Select
              options={modelOptions.map(model => ({
                value: model,
                label: model,
                description: describeModelForWizard(model),
              }))}
              defaultValue={defaultModel || modelOptions[0]}
              onChange={(value: string) => {
                setDefaultModel(value)
                setStep(4)
              }}
              onCancel={() => setStep(2)}
            />
          ) : (
            <>
              <Text>{t('setup.noProviderModel', locale)}</Text>
              <TextInput
                value={defaultModel}
                onChange={setDefaultModel}
                onSubmit={value => {
                  setDefaultModel(value.trim())
                  setStep(4)
                }}
                placeholder={t('setup.modelNamePlaceholder', locale)}
                columns={50}
                focus
                showCursor
                cursorOffset={defaultModel.length}
                onChangeCursorOffset={() => {}}
              />
            </>
          )}
        </Box>
      </Dialog>
    )
  }

  if (step === 4) {
    return (
      <Dialog
        title={t('setup.step4Title', locale)}
        onCancel={() => setStep(3)}
        inputGuide={(exitState: { pending: boolean }) => enterCancelGuide(exitState.pending)}
      >
        <Box flexDirection="column" gap={1}>
          <Text>{t('setup.configureMcpNow', locale)}</Text>
          {mcpServers.map(server => (
            <Text key={`${server.name}:${server.url}`}>
              - {server.name}: {server.url}
            </Text>
          ))}
          <Select
            options={[
              { value: 'yes', label: t('setup.yesConfigureNow', locale) },
              { value: 'no', label: t('setup.noSkip', locale) },
              ...(configureMcp ? [{ value: 'add', label: t('setup.addAnotherMcp', locale) }] : []),
              { value: 'next', label: t('setup.continue', locale) },
            ] as OptionWithDescription<string>[]}
            onChange={(value: string) => {
              if (value === 'yes') {
                setConfigureMcp(true)
                setMode('mcp-form')
              } else if (value === 'add') {
                setMode('mcp-form')
              } else if (value === 'no') {
                setConfigureMcp(false)
              } else {
                setStep(5)
              }
            }}
            onCancel={() => setStep(3)}
          />
        </Box>
      </Dialog>
    )
  }

  if (step === 5) {
    return (
      <Dialog
        title={t('setup.step5Title', locale)}
        onCancel={() => setStep(4)}
        inputGuide={(exitState: { pending: boolean }) => enterCancelGuide(exitState.pending)}
      >
        <Box flexDirection="column" gap={1}>
          <Text>{tf('setup.detectedIdes', { list: detectedIdeChoices.length > 0 ? detectedIdeChoices.join(', ') : t('common.no') }, locale)}</Text>
          <Select
            options={[
              { value: 'enable', label: t('setup.enableIde', locale) },
              { value: 'skip', label: t('setup.skipIde', locale) },
            ]}
            onChange={() => setStep(6)}
            onCancel={() => setStep(4)}
          />
        </Box>
      </Dialog>
    )
  }

  if (step === 6) {
    return (
      <Dialog
        title={t('setup.step6Title', locale)}
        onCancel={() => setStep(5)}
        inputGuide={(exitState: { pending: boolean }) => enterCancelGuide(exitState.pending)}
      >
        <Box flexDirection="column" gap={1}>
          <Text>{t('setup.pickTheme', locale)}</Text>
          <Select
            options={THEME_SETTINGS.map(value => ({
              value,
              label: value,
              description: value === theme ? t('setup.currentPreview', locale) : undefined,
            }))}
            defaultValue={theme}
            onChange={(value: string) => {
              setTheme(value as ThemeSetting)
              setStep(7)
            }}
            onCancel={() => setStep(5)}
          />
        </Box>
      </Dialog>
    )
  }

  return (
    <Dialog
      title={t('setup.step7Title', locale)}
      onCancel={() => setStep(6)}
      inputGuide={(exitState: { pending: boolean }) => enterCancelGuide(exitState.pending)}
    >
      <Box flexDirection="column" gap={1}>
        <Text>{tf('setup.summaryLocale', { value: selections.locale }, locale)}</Text>
        <Text>{tf('setup.summaryProviders', { value: selections.providers.length }, locale)}</Text>
        <Text>{tf('setup.summaryDefaultModel', { value: selections.defaultModel || t('common.no') }, locale)}</Text>
        <Text>{tf('setup.summaryMcp', { value: selections.mcpServers.length }, locale)}</Text>
        <Text>{tf('setup.summaryIde', { value: selections.ideIntegrations.length }, locale)}</Text>
        <Text>{tf('setup.summaryTheme', { value: selections.theme }, locale)}</Text>
        <Select
          options={[
            { value: 'confirm', label: t('setup.confirmSave', locale) },
            { value: 'back', label: t('setup.backPreviousStep', locale) },
          ]}
          onChange={(value: string) => {
            if (value === 'back') {
              setStep(6)
              return
            }
            const savedTo = persistSetupSelectionsAtomically(selections)
            onDone(tf('setup.saved', { path: savedTo }, locale), { display: 'system' })
          }}
          onCancel={() => setStep(6)}
        />
      </Box>
    </Dialog>
  )
}

export const call: LocalJSXCommandCall = async (onDone, _context, _args) => {
  return <SetupWizard onDone={onDone} />
}
