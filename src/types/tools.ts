export type ShellProgress = {
  output?: string
  fullOutput?: string
  elapsedTimeSeconds?: number
  totalLines?: number
  totalBytes?: number
  timeoutMs?: number
  taskId?: string
  [key: string]: unknown
}

export type BashProgress = ShellProgress & {
  command?: string
}

export type PowerShellProgress = ShellProgress & {
  command?: string
}

export type MCPProgress = {
  serverName?: string
  message?: string
  status?: string
  [key: string]: unknown
}

export type SkillToolProgress = {
  skillName?: string
  message?: string
  [key: string]: unknown
}

export type TaskOutputProgress = {
  taskId?: string
  summary?: string
  outputFile?: string
  [key: string]: unknown
}

export type WebSearchProgress = {
  query?: string
  provider?: string
  completed?: number
  total?: number
  [key: string]: unknown
}

export type AgentToolProgress = {
  agentId?: string
  agentName?: string
  status?: string
  summary?: string
  [key: string]: unknown
}

export type REPLToolProgress = {
  message?: string
  [key: string]: unknown
}

export type SdkWorkflowProgress = {
  workflowName?: string
  step?: string
  [key: string]: unknown
}

export type ToolProgressData =
  | BashProgress
  | PowerShellProgress
  | MCPProgress
  | SkillToolProgress
  | TaskOutputProgress
  | WebSearchProgress
  | AgentToolProgress
  | REPLToolProgress
  | SdkWorkflowProgress
  | Record<string, unknown>
