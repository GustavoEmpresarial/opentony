import chalk from 'chalk';
import figures from 'figures';
import * as React from 'react';
import { color, Text } from '../ink.js';
import type { MCPServerConnection } from '../services/mcp/types.js';
import { getAccountInformation, isClaudeAISubscriber } from './auth.js';
import { getLargeMemoryFiles, getMemoryFiles, MAX_MEMORY_CHARACTER_COUNT } from './claudemd.js';
import { getDoctorDiagnostic } from './doctorDiagnostic.js';
import { getAWSRegion, getDefaultVertexRegion, isEnvTruthy } from './envUtils.js';
import { getDisplayPath } from './file.js';
import { formatNumber } from './format.js';
import { getIdeClientName, type IDEExtensionInstallationStatus, isJetBrainsIde, toIDEDisplayName } from './ide.js';
import { getClaudeAiUserDefaultModelDescription, modelDisplayString } from './model/model.js';
import { getAPIProvider } from './model/providers.js';
import { resolveProviderRequest } from '../services/api/providerConfig.js';
import { getMTLSConfig } from './mtls.js';
import { checkInstall } from './nativeInstaller/index.js';
import { getProxyUrl } from './proxy.js';
import { SandboxManager } from './sandbox/sandbox-adapter.js';
import { getSettingsWithAllErrors } from './settings/allErrors.js';
import { getEnabledSettingSources, getSettingSourceDisplayNameCapitalized } from './settings/constants.js';
import { getManagedFileSettingsPresence, getPolicySettingsOrigin, getSettingsForSource } from './settings/settings.js';
import type { ThemeName } from './theme.js';
import { redactSecretValueForDisplay } from './providerProfile.js';
import { t, tf } from '../i18n/index.js';
export type Property = {
  label?: string;
  value: React.ReactNode | Array<string>;
};
export type Diagnostic = React.ReactNode;
export function buildSandboxProperties(): Property[] {
  if ("external" !== 'ant') {
    return [];
  }
  const isSandboxed = SandboxManager.isSandboxingEnabled();
  return [{
    label: t('statusLabels.bashSandbox'),
    value: isSandboxed ? t('statusLabels.enabled') : t('statusLabels.disabled')
  }];
}
export function buildIDEProperties(mcpClients: MCPServerConnection[], ideInstallationStatus: IDEExtensionInstallationStatus | null = null, theme: ThemeName): Property[] {
  const ideClient = mcpClients?.find(client => client.name === 'ide');
  if (ideInstallationStatus) {
    const ideName = toIDEDisplayName(ideInstallationStatus.ideType);
    const pluginOrExtension = isJetBrainsIde(ideInstallationStatus.ideType) ? 'plugin' : 'extension';
    if (ideInstallationStatus.error) {
      return [{
        label: t('statusLabels.ide'),
        value: <Text>
              {color('error', theme)(figures.cross)} Error installing {ideName}{' '}
              {pluginOrExtension}: {ideInstallationStatus.error}
              {'\n'}Please restart your IDE and try again.
            </Text>
      }];
    }
    if (ideInstallationStatus.installed) {
      if (ideClient && ideClient.type === 'connected') {
        if (ideInstallationStatus.installedVersion !== ideClient.serverInfo?.version) {
          return [{
            label: t('statusLabels.ide'),
            value: tf('statusLabels.connectedToServer', {
              name: ideName,
              type: pluginOrExtension,
              version: ideInstallationStatus.installedVersion,
              serverVersion: ideClient.serverInfo?.version ?? ''
            })
          }];
        } else {
          return [{
            label: t('statusLabels.ide'),
            value: tf('statusLabels.connectedTo', {
              name: ideName,
              type: pluginOrExtension,
              version: ideInstallationStatus.installedVersion
            })
          }];
        }
      } else {
        return [{
          label: t('statusLabels.ide'),
          value: tf('statusLabels.installed', {
            name: ideName,
            type: pluginOrExtension
          })
        }];
      }
    }
  } else if (ideClient) {
    const ideName = getIdeClientName(ideClient) ?? 'IDE';
    if (ideClient.type === 'connected') {
      return [{
        label: t('statusLabels.ide'),
        value: tf('statusLabels.connectedToGeneric', { name: ideName })
      }];
    } else {
      return [{
        label: t('statusLabels.ide'),
        value: <Text>{color('error', theme)(figures.cross)} {tf('statusLabels.notConnectedTo', { name: ideName })}</Text>
      }];
    }
  }
  return [];
}
export function buildMcpProperties(clients: MCPServerConnection[] = [], theme: ThemeName): Property[] {
  const servers = clients.filter(client => client.name !== 'ide');
  if (!servers.length) {
    return [];
  }

  // Summary instead of a full server list — 20+ servers wrapped onto many
  // rows, dominating the Status pane. Show counts by state + /mcp hint.
  const byState = {
    connected: 0,
    pending: 0,
    needsAuth: 0,
    failed: 0
  };
  for (const s of servers) {
    if (s.type === 'connected') byState.connected++;else if (s.type === 'pending') byState.pending++;else if (s.type === 'needs-auth') byState.needsAuth++;else byState.failed++;
  }
  const parts: string[] = [];
  if (byState.connected) parts.push(color('success', theme)(tf('commands.mcp.connected', { count: String(byState.connected) })));
  if (byState.needsAuth) parts.push(color('warning', theme)(tf('commands.mcp.needsAuth', { count: String(byState.needsAuth) })));
  if (byState.pending) parts.push(color('inactive', theme)(tf('commands.mcp.pending', { count: String(byState.pending) })));
  if (byState.failed) parts.push(color('error', theme)(tf('commands.mcp.failed', { count: String(byState.failed) })));
  return [{
    label: t('statusLabels.mcpServers'),
    value: `${parts.join(', ')} ${color('inactive', theme)('· /mcp')}`
  }];
}
export async function buildMemoryDiagnostics(): Promise<Diagnostic[]> {
  const files = await getMemoryFiles();
  const largeFiles = getLargeMemoryFiles(files);
  const diagnostics: Diagnostic[] = [];
  largeFiles.forEach(file => {
    const displayPath = getDisplayPath(file.path);
    diagnostics.push(tf('statusLabels.largeFileWarning', {
      path: displayPath,
      size: formatNumber(file.content.length),
      max: formatNumber(MAX_MEMORY_CHARACTER_COUNT)
    }));
  });
  return diagnostics;
}
export function buildSettingSourcesProperties(): Property[] {
  const enabledSources = getEnabledSettingSources();

  // Filter to only sources that actually have settings loaded
  const sourcesWithSettings = enabledSources.filter(source => {
    const settings = getSettingsForSource(source);
    return settings !== null && Object.keys(settings).length > 0;
  });

  // Map internal names to user-friendly names
  // For policySettings, distinguish between remote and local (or skip if neither exists)
  const sourceNames = sourcesWithSettings.map(source => {
    if (source === 'policySettings') {
      const origin = getPolicySettingsOrigin();
      if (origin === null) {
        return null; // Skip - no policy settings exist
      }
      switch (origin) {
        case 'remote':
          return t('statusLabels.enterpriseManagedRemote');
        case 'plist':
          return t('statusLabels.enterpriseManagedPlist');
        case 'hklm':
          return t('statusLabels.enterpriseManagedHklm');
        case 'file':
          {
            const {
              hasBase,
              hasDropIns
            } = getManagedFileSettingsPresence();
            if (hasBase && hasDropIns) {
              return t('statusLabels.enterpriseManagedFileDropins');
            }
            if (hasDropIns) {
              return t('statusLabels.enterpriseManagedDropins');
            }
            return t('statusLabels.enterpriseManagedFile');
          }
        case 'hkcu':
          return t('statusLabels.enterpriseManagedHkcu');
      }
    }
    return getSettingSourceDisplayNameCapitalized(source);
  }).filter((name): name is string => name !== null);
  return [{
    label: t('statusLabels.settingSources'),
    value: sourceNames
  }];
}
export async function buildInstallationDiagnostics(): Promise<Diagnostic[]> {
  const installWarnings = await checkInstall();
  return installWarnings.map(warning => warning.message);
}
export async function buildInstallationHealthDiagnostics(): Promise<Diagnostic[]> {
  const diagnostic = await getDoctorDiagnostic();
  const items: Diagnostic[] = [];
  const {
    errors: validationErrors
  } = getSettingsWithAllErrors();
  if (validationErrors.length > 0) {
    const invalidFiles = Array.from(new Set(validationErrors.map(error => error.file)));
    const fileList = invalidFiles.join(', ');
    items.push(tf('statusLabels.invalidSettingsFiles', { files: fileList }));
  }

  // Add warnings from doctor diagnostic (includes leftover installations, config mismatches, etc.)
  diagnostic.warnings.forEach(warning => {
    items.push(warning.issue);
  });
  if (diagnostic.hasUpdatePermissions === false) {
    items.push(t('statusLabels.noWritePermissions'));
  }
  return items;
}
export function buildAccountProperties(): Property[] {
  const accountInfo = getAccountInformation();
  if (!accountInfo) {
    return [];
  }
  const properties: Property[] = [];
  if (accountInfo.subscription) {
    properties.push({
      label: t('statusLabels.loginMethod'),
      value: `${accountInfo.subscription} Account`
    });
  }
  if (accountInfo.tokenSource) {
    properties.push({
      label: t('statusLabels.authToken'),
      value: accountInfo.tokenSource
    });
  }
  if (accountInfo.apiKeySource) {
    properties.push({
      label: t('statusLabels.apiKey'),
      value: accountInfo.apiKeySource
    });
  }

  // Hide sensitive account info in demo mode
  if (accountInfo.organization && !process.env.IS_DEMO) {
    properties.push({
      label: t('statusLabels.organization'),
      value: accountInfo.organization
    });
  }
  if (accountInfo.email && !process.env.IS_DEMO) {
    properties.push({
      label: t('statusLabels.email'),
      value: accountInfo.email
    });
  }
  return properties;
}
export function buildAPIProviderProperties(): Property[] {
  const apiProvider = getAPIProvider();
  const properties: Property[] = [];
  if (apiProvider !== 'firstParty') {
    const providerLabel = {
      bedrock: 'AWS Bedrock',
      vertex: 'Google Vertex AI',
      foundry: 'Microsoft Foundry',
      openai: 'OpenAI-compatible',
      codex: 'Codex',
      gemini: 'Google Gemini',
      github: 'GitHub Models',
      Mistral: 'Mistral',
    }[apiProvider];
    properties.push({
      label: t('statusLabels.apiProvider'),
      value: providerLabel
    });
  }
  if (apiProvider === 'firstParty') {
    const anthropicBaseUrl = process.env.ANTHROPIC_BASE_URL;
    if (anthropicBaseUrl) {
      properties.push({
        label: t('statusLabels.anthropicBaseUrl'),
        value: anthropicBaseUrl
      });
    }
  } else if (apiProvider === 'bedrock') {
    const bedrockBaseUrl = process.env.BEDROCK_BASE_URL;
    if (bedrockBaseUrl) {
      properties.push({
        label: t('statusLabels.bedrockBaseUrl'),
        value: bedrockBaseUrl
      });
    }
    properties.push({
      label: t('statusLabels.awsRegion'),
      value: getAWSRegion()
    });
    if (isEnvTruthy(process.env.CLAUDE_CODE_SKIP_BEDROCK_AUTH)) {
      properties.push({
        value: t('statusLabels.awsAuthSkipped')
      });
    }
  } else if (apiProvider === 'vertex') {
    const vertexBaseUrl = process.env.VERTEX_BASE_URL;
    if (vertexBaseUrl) {
      properties.push({
        label: t('statusLabels.vertexBaseUrl'),
        value: vertexBaseUrl
      });
    }
    const gcpProject = process.env.ANTHROPIC_VERTEX_PROJECT_ID;
    if (gcpProject) {
      properties.push({
        label: t('statusLabels.gcpProject'),
        value: gcpProject
      });
    }
    properties.push({
      label: t('statusLabels.defaultRegion'),
      value: getDefaultVertexRegion()
    });
    if (isEnvTruthy(process.env.CLAUDE_CODE_SKIP_VERTEX_AUTH)) {
      properties.push({
        value: 'GCP auth skipped'
      });
    }
  } else if (apiProvider === 'foundry') {
    const foundryBaseUrl = process.env.ANTHROPIC_FOUNDRY_BASE_URL;
    if (foundryBaseUrl) {
      properties.push({
        label: t('statusLabels.foundryBaseUrl'),
        value: foundryBaseUrl
      });
    }
    const foundryResource = process.env.ANTHROPIC_FOUNDRY_RESOURCE;
    if (foundryResource) {
      properties.push({
        label: t('statusLabels.foundryResource'),
        value: foundryResource
      });
    }
    if (isEnvTruthy(process.env.CLAUDE_CODE_SKIP_FOUNDRY_AUTH)) {
      properties.push({
        value: t('statusLabels.foundryAuthSkipped')
      });
    }
  } else if (apiProvider === 'openai') {
    const openaiBaseUrl = process.env.OPENAI_BASE_URL;
    if (openaiBaseUrl) {
      properties.push({
        label: t('statusLabels.openaiBaseUrl'),
        value: redactSecretValueForDisplay(openaiBaseUrl, process.env) ?? openaiBaseUrl
      });
    }
    const openaiModel = process.env.OPENAI_MODEL;
    if (openaiModel) {
      // Build display model string with resolved model + reasoning effort
      let modelDisplay = openaiModel;
      const resolved = resolveProviderRequest({ model: openaiModel });
      const resolvedModel = resolved.resolvedModel;
      const reasoningEffort = resolved.reasoning?.effort;
      if (resolvedModel && resolvedModel !== openaiModel.toLowerCase()) {
        // Show resolved model name
        modelDisplay = resolvedModel;
      }
      if (reasoningEffort) {
        modelDisplay = `${modelDisplay} (${reasoningEffort})`;
      }
      properties.push({
        label: 'Model',
        value: redactSecretValueForDisplay(modelDisplay, process.env) ?? modelDisplay
      });
    }
  } else if (apiProvider === 'codex') {
    const codexBaseUrl = process.env.OPENAI_BASE_URL;
    if (codexBaseUrl) {
      properties.push({
        label: 'Codex base URL',
        value: redactSecretValueForDisplay(codexBaseUrl, process.env) ?? codexBaseUrl
      });
    }
    const openaiModel = process.env.OPENAI_MODEL;
    if (openaiModel) {
      // Build display model string with resolved model + reasoning effort
      let modelDisplay = openaiModel;
      const resolved = resolveProviderRequest({ model: openaiModel });
      const resolvedModel = resolved.resolvedModel;
      const reasoningEffort = resolved.reasoning?.effort;
      if (resolvedModel && resolvedModel !== openaiModel.toLowerCase()) {
        // Show resolved model name
        modelDisplay = resolvedModel;
      }
      if (reasoningEffort) {
        modelDisplay = `${modelDisplay} (${reasoningEffort})`;
      }
      properties.push({
        label: 'Model',
        value: redactSecretValueForDisplay(modelDisplay, process.env) ?? modelDisplay
      });
    }
  } else if (apiProvider === 'gemini') {
    const geminiBaseUrl = process.env.GEMINI_BASE_URL;
    if (geminiBaseUrl) {
      properties.push({
        label: 'Gemini base URL',
        value: redactSecretValueForDisplay(geminiBaseUrl, process.env) ?? geminiBaseUrl
      });
    }
    const geminiModel = process.env.GEMINI_MODEL;
    if (geminiModel) {
      properties.push({
        label: 'Model',
        value: redactSecretValueForDisplay(geminiModel, process.env) ?? geminiModel
      });
    }
  } else if (apiProvider === 'mistral') {
    const mistralBaseUrl = process.env.MISTRAL_BASE_URL;
    if (mistralBaseUrl) {
      properties.push({
        label: 'Mistral base URL',
        value: redactSecretValueForDisplay(mistralBaseUrl, process.env) ?? mistralBaseUrl
      })
    }
    const mistralModel = process.env.MISTRAL_MODEL;
    if (mistralModel) {
      properties.push({
        label: 'Model',
        value: redactSecretValueForDisplay(mistralModel, process.env) ?? mistralModel
      })
    }
  }
  const proxyUrl = getProxyUrl();
  if (proxyUrl) {
    properties.push({
      label: t('statusLabels.proxy'),
      value: proxyUrl
    });
  }
  const mtlsConfig = getMTLSConfig();
  if (process.env.NODE_EXTRA_CA_CERTS) {
    properties.push({
      label: t('statusLabels.additionalCaCert'),
      value: process.env.NODE_EXTRA_CA_CERTS
    });
  }
  if (mtlsConfig) {
    if (mtlsConfig.cert && process.env.CLAUDE_CODE_CLIENT_CERT) {
      properties.push({
        label: t('statusLabels.mtlsClientCert'),
        value: process.env.CLAUDE_CODE_CLIENT_CERT
      });
    }
    if (mtlsConfig.key && process.env.CLAUDE_CODE_CLIENT_KEY) {
      properties.push({
        label: t('statusLabels.mtlsClientKey'),
        value: process.env.CLAUDE_CODE_CLIENT_KEY
      });
    }
  }
  return properties;
}
export function getModelDisplayLabel(mainLoopModel: string | null): string {
  let modelLabel = modelDisplayString(mainLoopModel);
  if (mainLoopModel === null && isClaudeAISubscriber()) {
    const description = getClaudeAiUserDefaultModelDescription();
    modelLabel = `${chalk.bold('Default')} ${description}`;
  }
  return modelLabel;
}
