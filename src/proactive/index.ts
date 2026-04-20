let proactiveActive = false
let proactivePaused = false
let contextBlocked = false

export function isProactiveActive(): boolean {
  return proactiveActive
}

export function activateProactive(_source?: string): void {
  proactiveActive = true
}

export function deactivateProactive(): void {
  proactiveActive = false
}

export function isProactivePaused(): boolean {
  return proactivePaused
}

export function setProactivePaused(value: boolean): void {
  proactivePaused = value
}

export function setContextBlocked(value: boolean): void {
  contextBlocked = value
}

export function getContextBlocked(): boolean {
  return contextBlocked
}
