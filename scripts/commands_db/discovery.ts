import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import ts from 'typescript'

const COMMANDS_FILE = 'src/commands.ts'
const HELP_MESSAGES_FILE = 'src/i18n/messages/en.ts'

export type DiscoveredArg = {
  arg_name: string
  arg_type: string | null
  required: number
  default_val: string | null
  description: string | null
}

export type DiscoveredCommand = {
  name: string
  description: string
  help_text: string | null
  args: string | null
  source_file: string
  source_line: number
  category: string | null
  is_hidden: number
  is_deprecated: number
  is_experimental: number
  aliases: string[]
  structuredArgs: DiscoveredArg[]
}

export type DiscoveryResult = {
  commands: DiscoveredCommand[]
  registryNames: Set<string>
  helpNames: Set<string>
  missingFromRegistry: string[]
  missingFromHelp: string[]
}

function canonicalizeName(name: string, helpNames: Set<string>): string {
  if (helpNames.has(name)) {
    return name
  }
  const squashed = name.replace(/-/gu, '')
  if (helpNames.has(squashed)) {
    return squashed
  }
  return name
}

type ExportRef = {
  filePath: string
  exportName: string
}

type ParsedCommandObject = {
  objectNode: ts.ObjectLiteralExpression
  name: string | null
  description: string | null
  helpText: string | null
  args: string | null
  aliases: string[]
  isHidden: number
  isLikelyCommand: boolean
}

function createSourceFile(path: string): ts.SourceFile {
  const text = readFileSync(path, 'utf8')
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
}

function unwrapExpression(expr: ts.Expression): ts.Expression {
  let cur = expr
  while (true) {
    if (ts.isParenthesizedExpression(cur)) {
      cur = cur.expression
      continue
    }
    if (ts.isAsExpression(cur)) {
      cur = cur.expression
      continue
    }
    if (ts.isSatisfiesExpression(cur)) {
      cur = cur.expression
      continue
    }
    if (ts.isNonNullExpression(cur)) {
      cur = cur.expression
      continue
    }
    return cur
  }
}

function toKebabCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/_/g, '-')
    .toLowerCase()
}

function expressionToString(expr: ts.Expression): string | null {
  const unwrapped = unwrapExpression(expr)
  if (ts.isStringLiteralLike(unwrapped)) {
    return unwrapped.text
  }
  if (ts.isNoSubstitutionTemplateLiteral(unwrapped)) {
    return unwrapped.text
  }
  if (ts.isTemplateExpression(unwrapped)) {
    let out = unwrapped.head.text
    for (const span of unwrapped.templateSpans) {
      out += '${...}'
      out += span.literal.text
    }
    return out
  }
  if (unwrapped.kind === ts.SyntaxKind.TrueKeyword) {
    return 'true'
  }
  if (unwrapped.kind === ts.SyntaxKind.FalseKeyword) {
    return 'false'
  }
  return null
}

function extractReturnObjectFromFunction(
  expr: ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration,
): ts.ObjectLiteralExpression | null {
  if (ts.isObjectLiteralExpression(expr.body)) {
    return expr.body
  }
  if (ts.isParenthesizedExpression(expr.body) && ts.isObjectLiteralExpression(expr.body.expression)) {
    return expr.body.expression
  }
  if (ts.isBlock(expr.body)) {
    for (const statement of expr.body.statements) {
      if (ts.isReturnStatement(statement) && statement.expression) {
        const ret = unwrapExpression(statement.expression)
        if (ts.isObjectLiteralExpression(ret)) {
          return ret
        }
      }
    }
  }
  return null
}

function extractIdentifiersFromArrayLiteral(arrayLiteral: ts.ArrayLiteralExpression): string[] {
  const results: string[] = []
  for (const element of arrayLiteral.elements) {
    if (ts.isIdentifier(element)) {
      results.push(element.text)
      continue
    }
    if (ts.isCallExpression(element) && ts.isIdentifier(element.expression)) {
      results.push(element.expression.text)
      continue
    }
    if (ts.isSpreadElement(element)) {
      const expr = unwrapExpression(element.expression)
      if (ts.isArrayLiteralExpression(expr)) {
        results.push(...extractIdentifiersFromArrayLiteral(expr))
        continue
      }
      if (ts.isConditionalExpression(expr)) {
        const whenTrue = unwrapExpression(expr.whenTrue)
        const whenFalse = unwrapExpression(expr.whenFalse)
        if (ts.isArrayLiteralExpression(whenTrue)) {
          results.push(...extractIdentifiersFromArrayLiteral(whenTrue))
        }
        if (ts.isArrayLiteralExpression(whenFalse)) {
          results.push(...extractIdentifiersFromArrayLiteral(whenFalse))
        }
      }
    }
  }
  return results
}

function getVariableDeclarationByName(
  sourceFile: ts.SourceFile,
  name: string,
): ts.VariableDeclaration | null {
  let found: ts.VariableDeclaration | null = null
  sourceFile.forEachChild(node => {
    if (!ts.isVariableStatement(node)) {
      return
    }
    for (const decl of node.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.name.text === name) {
        found = decl
      }
    }
  })
  return found
}

function getImportMap(sourceFile: ts.SourceFile): Map<string, string> {
  const importMap = new Map<string, string>()
  sourceFile.forEachChild(node => {
    if (!ts.isImportDeclaration(node) || !node.importClause) {
      return
    }
    const specifier = node.moduleSpecifier
    if (!ts.isStringLiteral(specifier)) {
      return
    }
    const modulePath = specifier.text
    if (node.importClause.name) {
      importMap.set(node.importClause.name.text, modulePath)
    }
    if (node.importClause.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) {
      for (const element of node.importClause.namedBindings.elements) {
        importMap.set(element.name.text, modulePath)
      }
    }
  })
  return importMap
}

function resolveModulePath(baseDir: string, modulePath: string): string | null {
  const withoutExt = resolve(baseDir, modulePath.replace(/\.js$/u, ''))
  const candidates = [
    `${withoutExt}.ts`,
    `${withoutExt}.tsx`,
    `${withoutExt}.js`,
    `${withoutExt}.jsx`,
    resolve(withoutExt, 'index.ts'),
    resolve(withoutExt, 'index.tsx'),
    resolve(withoutExt, 'index.js'),
    resolve(withoutExt, 'index.jsx'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

function getObjectProperty(
  objectNode: ts.ObjectLiteralExpression,
  key: string,
): ts.ObjectLiteralElementLike | null {
  for (const property of objectNode.properties) {
    if (ts.isPropertyAssignment(property) || ts.isMethodDeclaration(property) || ts.isGetAccessorDeclaration(property)) {
      const name = property.name
      if (!name) continue
      if (ts.isIdentifier(name) && name.text === key) {
        return property
      }
      if (ts.isStringLiteralLike(name) && name.text === key) {
        return property
      }
    }
  }
  return null
}

function getBooleanPropertyValue(
  objectNode: ts.ObjectLiteralExpression,
  key: string,
): number {
  const prop = getObjectProperty(objectNode, key)
  if (!prop) {
    return 0
  }
  if (ts.isPropertyAssignment(prop)) {
    const expr = unwrapExpression(prop.initializer)
    if (expr.kind === ts.SyntaxKind.TrueKeyword) return 1
    if (expr.kind === ts.SyntaxKind.FalseKeyword) return 0
  }
  if (ts.isGetAccessorDeclaration(prop) && prop.body) {
    for (const statement of prop.body.statements) {
      if (ts.isReturnStatement(statement) && statement.expression) {
        const expr = unwrapExpression(statement.expression)
        if (expr.kind === ts.SyntaxKind.TrueKeyword) return 1
        if (expr.kind === ts.SyntaxKind.FalseKeyword) return 0
      }
    }
  }
  return 0
}

function getStringPropertyValue(
  objectNode: ts.ObjectLiteralExpression,
  key: string,
): string | null {
  const prop = getObjectProperty(objectNode, key)
  if (!prop) {
    return null
  }
  if (ts.isPropertyAssignment(prop)) {
    return expressionToString(prop.initializer)
  }
  if (ts.isGetAccessorDeclaration(prop) && prop.body) {
    for (const statement of prop.body.statements) {
      if (ts.isReturnStatement(statement) && statement.expression) {
        return expressionToString(statement.expression)
      }
    }
  }
  return null
}

function getStringArrayPropertyValue(
  objectNode: ts.ObjectLiteralExpression,
  key: string,
): string[] {
  const prop = getObjectProperty(objectNode, key)
  if (!prop || !ts.isPropertyAssignment(prop)) {
    return []
  }
  const init = unwrapExpression(prop.initializer)
  if (!ts.isArrayLiteralExpression(init)) {
    return []
  }
  return init.elements
    .map(element => (ts.isStringLiteralLike(element) ? element.text : null))
    .filter((value): value is string => Boolean(value))
}

function parseStructuredArgs(argsHint: string | null): DiscoveredArg[] {
  if (!argsHint) {
    return []
  }
  const groups = argsHint.match(/(\[[^\]]+\]|<[^>]+>)/g) ?? []
  return groups.map(group => {
    const required = group.startsWith('<') ? 1 : 0
    const raw = group.slice(1, -1).trim()
    const isFlag = raw.startsWith('--')
    const isEnum = raw.includes('|')
    return {
      arg_name: raw,
      arg_type: isFlag ? 'flag' : isEnum ? 'enum' : 'string',
      required,
      default_val: null,
      description: null,
    }
  })
}

function inferCategoryFromSourceFile(sourceFile: string): string | null {
  const normalized = sourceFile.replace(/\\/gu, '/')
  const marker = 'src/commands/'
  const idx = normalized.indexOf(marker)
  if (idx < 0) {
    return null
  }
  const rest = normalized.slice(idx + marker.length)
  const first = rest.split('/')[0]
  if (!first) {
    return null
  }
  if (first.includes('.')) {
    return 'core'
  }
  return first
}

function toSourceLine(sourceFile: ts.SourceFile, pos: number): number {
  return sourceFile.getLineAndCharacterOfPosition(pos).line + 1
}

function resolveExpressionToObjectLiteral(
  expr: ts.Expression | undefined,
  variableMap: Map<string, ts.Expression>,
  functionMap: Map<string, ts.FunctionDeclaration>,
): ts.ObjectLiteralExpression | null {
  if (!expr) {
    return null
  }
  const current = unwrapExpression(expr)
  if (ts.isObjectLiteralExpression(current)) {
    return current
  }
  if (ts.isIdentifier(current)) {
    const variableExpr = variableMap.get(current.text)
    if (variableExpr) {
      return resolveExpressionToObjectLiteral(variableExpr, variableMap, functionMap)
    }
    const functionDecl = functionMap.get(current.text)
    if (functionDecl) {
      return extractReturnObjectFromFunction(functionDecl)
    }
    return null
  }
  if (ts.isArrowFunction(current) || ts.isFunctionExpression(current)) {
    return extractReturnObjectFromFunction(current)
  }
  if (ts.isCallExpression(current) && ts.isIdentifier(current.expression)) {
    if (current.arguments.length > 0) {
      const firstArg = unwrapExpression(current.arguments[0] as ts.Expression)
      if (ts.isObjectLiteralExpression(firstArg)) {
        return firstArg
      }
    }
    const functionDecl = functionMap.get(current.expression.text)
    if (functionDecl) {
      return extractReturnObjectFromFunction(functionDecl)
    }
  }
  return null
}

function parseCommandObject(
  objectNode: ts.ObjectLiteralExpression,
  _sourceFileNode: ts.SourceFile,
): ParsedCommandObject {
  const name = getStringPropertyValue(objectNode, 'name')
  const description = getStringPropertyValue(objectNode, 'description')
  const whenToUse = getStringPropertyValue(objectNode, 'whenToUse')
  const args = getStringPropertyValue(objectNode, 'argumentHint')
  const aliases = getStringArrayPropertyValue(objectNode, 'aliases')
  const isHidden = getBooleanPropertyValue(objectNode, 'isHidden')
  const typeValue = getStringPropertyValue(objectNode, 'type')
  const hasPromptHandler = Boolean(getObjectProperty(objectNode, 'getPromptForCommand'))
  const hasLoader = Boolean(getObjectProperty(objectNode, 'load'))
  const hasDescription = Boolean(description)
  const isLikelyCommand =
    Boolean(name) ||
    ((typeValue === 'local' || typeValue === 'local-jsx' || typeValue === 'prompt') &&
      (hasPromptHandler || hasLoader || hasDescription))

  return {
    objectNode,
    name,
    description,
    helpText: whenToUse,
    args,
    aliases,
    isHidden,
    isLikelyCommand,
  }
}

type ModuleExportMap = Map<string, ParsedCommandObject>

function listCommandSourceFiles(root: string): string[] {
  const dir = resolve(root, 'src/commands')
  const out: string[] = []
  function walk(current: string): void {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = resolve(current, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      if (!/\.(ts|tsx|js|jsx)$/u.test(entry.name)) {
        continue
      }
      out.push(full)
    }
  }
  walk(dir)
  return out
}

function parseModuleExports(filePath: string): ModuleExportMap {
  const sourceFile = createSourceFile(filePath)
  const variableMap = new Map<string, ts.Expression>()
  const functionMap = new Map<string, ts.FunctionDeclaration>()
  const moduleExports: ModuleExportMap = new Map()
  const explicitNamedExports = new Map<string, string>()

  sourceFile.forEachChild(node => {
    if (ts.isFunctionDeclaration(node) && node.name) {
      functionMap.set(node.name.text, node)
    }
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer) {
          variableMap.set(decl.name.text, decl.initializer)
        }
      }
      const hasExport = node.modifiers?.some(mod => mod.kind === ts.SyntaxKind.ExportKeyword) ?? false
      if (hasExport) {
        for (const decl of node.declarationList.declarations) {
          if (!ts.isIdentifier(decl.name)) continue
          const objectNode = resolveExpressionToObjectLiteral(
            decl.initializer,
            variableMap,
            functionMap,
          )
          if (!objectNode) continue
          moduleExports.set(decl.name.text, parseCommandObject(objectNode, sourceFile))
        }
      }
    }
    if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const el of node.exportClause.elements) {
        const localName = el.propertyName?.text ?? el.name.text
        explicitNamedExports.set(el.name.text, localName)
      }
    }
  })

  sourceFile.forEachChild(node => {
    if (ts.isExportAssignment(node)) {
      const objectNode = resolveExpressionToObjectLiteral(node.expression, variableMap, functionMap)
      if (objectNode) {
        moduleExports.set('default', parseCommandObject(objectNode, sourceFile))
      }
    }
  })

  for (const [exportName, localName] of explicitNamedExports.entries()) {
    if (moduleExports.has(exportName)) {
      continue
    }
    const init = variableMap.get(localName)
    const objectNode = resolveExpressionToObjectLiteral(init, variableMap, functionMap)
    if (!objectNode) {
      continue
    }
    moduleExports.set(exportName, parseCommandObject(objectNode, sourceFile))
  }

  return moduleExports
}

function getHelpDescriptionsMap(root: string): Map<string, string> {
  const filePath = resolve(root, HELP_MESSAGES_FILE)
  const sourceFile = createSourceFile(filePath)
  const help = new Map<string, string>()

  function getPropertyFromObject(
    objectNode: ts.ObjectLiteralExpression,
    key: string,
  ): ts.ObjectLiteralElementLike | null {
    for (const property of objectNode.properties) {
      if (!('name' in property) || !property.name) continue
      const name = property.name
      if (ts.isIdentifier(name) && name.text === key) return property
      if (ts.isStringLiteralLike(name) && name.text === key) return property
    }
    return null
  }

  sourceFile.forEachChild(node => {
    if (!ts.isVariableStatement(node)) return
    for (const decl of node.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || decl.name.text !== 'messagesEn') continue
      const init = unwrapExpression(decl.initializer as ts.Expression)
      if (!ts.isObjectLiteralExpression(init)) continue
      const commandsProp = getPropertyFromObject(init, 'commands')
      if (!commandsProp || !ts.isPropertyAssignment(commandsProp)) continue
      const commandsObj = unwrapExpression(commandsProp.initializer)
      if (!ts.isObjectLiteralExpression(commandsObj)) continue
      const descProp = getPropertyFromObject(commandsObj, 'descriptions')
      if (!descProp || !ts.isPropertyAssignment(descProp)) continue
      const descObj = unwrapExpression(descProp.initializer)
      if (!ts.isObjectLiteralExpression(descObj)) continue
      for (const property of descObj.properties) {
        if (!ts.isPropertyAssignment(property)) continue
        const key = ts.isIdentifier(property.name)
          ? property.name.text
          : ts.isStringLiteralLike(property.name)
            ? property.name.text
            : null
        if (!key) continue
        const value = expressionToString(property.initializer)
        if (!value) continue
        help.set(key, value)
      }
    }
  })

  return help
}

function parseRegistryReferences(root: string): Map<string, ExportRef> {
  const commandsPath = resolve(root, COMMANDS_FILE)
  const sourceFile = createSourceFile(commandsPath)
  const importMap = getImportMap(sourceFile)
  const commandIdentifiers = new Set<string>()

  const internalDecl = getVariableDeclarationByName(sourceFile, 'INTERNAL_ONLY_COMMANDS')
  if (internalDecl?.initializer) {
    const init = unwrapExpression(internalDecl.initializer)
    if (ts.isArrayLiteralExpression(init)) {
      for (const id of extractIdentifiersFromArrayLiteral(init)) {
        commandIdentifiers.add(id)
      }
    }
  }

  const commandsDecl = getVariableDeclarationByName(sourceFile, 'COMMANDS')
  if (commandsDecl?.initializer) {
    const init = unwrapExpression(commandsDecl.initializer)
    if (ts.isCallExpression(init) && init.arguments.length > 0) {
      const maybeArrow = unwrapExpression(init.arguments[0] as ts.Expression)
      if (ts.isArrowFunction(maybeArrow)) {
        let arr: ts.ArrayLiteralExpression | null = null
        if (ts.isArrayLiteralExpression(maybeArrow.body)) {
          arr = maybeArrow.body
        } else if (ts.isParenthesizedExpression(maybeArrow.body) && ts.isArrayLiteralExpression(maybeArrow.body.expression)) {
          arr = maybeArrow.body.expression
        }
        if (arr) {
          for (const id of extractIdentifiersFromArrayLiteral(arr)) {
            commandIdentifiers.add(id)
          }
        }
      }
    }
  }

  const exportRefs = new Map<string, ExportRef>()
  const baseDir = dirname(commandsPath)

  sourceFile.forEachChild(node => {
    if (!ts.isVariableStatement(node)) return
    for (const decl of node.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name)) continue
      const id = decl.name.text
      if (!commandIdentifiers.has(id)) continue
      exportRefs.set(id, { filePath: commandsPath, exportName: id })
    }
  })

  for (const identifier of commandIdentifiers) {
    if (exportRefs.has(identifier)) continue
    const modulePath = importMap.get(identifier)
    if (!modulePath) continue
    const resolvedModule = resolveModulePath(baseDir, modulePath)
    if (!resolvedModule) continue
    const exportName = identifier
    const commandsModuleImport = sourceFile.statements.find(stmt => {
      if (!ts.isImportDeclaration(stmt) || !stmt.importClause) return false
      if (!ts.isStringLiteral(stmt.moduleSpecifier) || stmt.moduleSpecifier.text !== modulePath) return false
      if (stmt.importClause.name?.text === identifier) return true
      if (stmt.importClause.namedBindings && ts.isNamedImports(stmt.importClause.namedBindings)) {
        return stmt.importClause.namedBindings.elements.some(el => el.name.text === identifier)
      }
      return false
    }) as ts.ImportDeclaration | undefined

    const isDefaultImport =
      commandsModuleImport?.importClause?.name?.text === identifier
    exportRefs.set(identifier, {
      filePath: resolvedModule,
      exportName: isDefaultImport ? 'default' : exportName,
    })
  }

  return exportRefs
}

function fallbackNameFromRef(identifier: string, filePath: string): string {
  const normalized = filePath.replace(/\\/gu, '/')
  if (normalized.endsWith('/index.js') || normalized.endsWith('/index.ts') || normalized.endsWith('/index.tsx')) {
    const parts = normalized.split('/')
    const parent = parts[parts.length - 2]
    if (parent && parent !== 'commands') {
      return parent
    }
  }
  const fileName = normalized.split('/').pop() ?? identifier
  const stripped = fileName.replace(/\.(t|j)sx?$/u, '')
  if (stripped && stripped !== 'index') {
    return stripped
  }
  return toKebabCase(identifier)
}

export function discoverCommands(root = process.cwd()): DiscoveryResult {
  const exportRefs = parseRegistryReferences(root)
  const helpDescriptions = getHelpDescriptionsMap(root)
  const helpNames = new Set(helpDescriptions.keys())
  const moduleCache = new Map<string, ModuleExportMap>()
  const dedup = new Map<string, DiscoveredCommand>()
  const registryNames = new Set<string>()

  for (const [identifier, ref] of exportRefs.entries()) {
    let parsed = moduleCache.get(ref.filePath)
    if (!parsed) {
      parsed = parseModuleExports(ref.filePath)
      moduleCache.set(ref.filePath, parsed)
    }
    const commandObj = parsed.get(ref.exportName)
    if (commandObj && !commandObj.isLikelyCommand) {
      continue
    }
    const provisionalName = fallbackNameFromRef(identifier, ref.filePath)
    let name = commandObj?.name ?? null
    if (!name || name === 'stub') {
      name = provisionalName
    }
    if (!name) {
      continue
    }
    name = canonicalizeName(name, helpNames)
    if (!commandObj && ref.filePath.endsWith('/src/commands.ts') && name === 'commands') {
      continue
    }
    const sourceFile = relative(root, ref.filePath)
    const sourceNode = createSourceFile(ref.filePath)
    const sourceLine = commandObj
      ? (() => {
          const nameProp = getObjectProperty(commandObj.objectNode, 'name')
          return toSourceLine(
            sourceNode,
            nameProp?.getStart(sourceNode) ?? commandObj.objectNode.getStart(sourceNode),
          )
        })()
      : 1
    const helpDescription = helpDescriptions.get(name) ?? null
    const resolvedDescription =
      commandObj?.description ?? helpDescription ?? `Slash command /${name}`
    if (!commandObj && ref.filePath.endsWith('/src/commands.ts') && !resolvedDescription) {
      continue
    }
    registryNames.add(name)
    const args = commandObj?.args ?? null
    const textProbe = `${resolvedDescription} ${commandObj?.helpText ?? ''}`.toLowerCase()
    const isDeprecated = textProbe.includes('deprecated') ? 1 : 0
    const isExperimental = textProbe.includes('experimental') ? 1 : 0
    const existing = dedup.get(name)
    const candidate: DiscoveredCommand = {
      name,
      description: resolvedDescription,
      help_text: commandObj?.helpText ?? null,
      args,
      source_file: sourceFile,
      source_line: sourceLine,
      category: inferCategoryFromSourceFile(sourceFile),
      is_hidden: commandObj?.isHidden ?? 0,
      is_deprecated: isDeprecated,
      is_experimental: isExperimental,
      aliases: [...(commandObj?.aliases ?? [])],
      structuredArgs: parseStructuredArgs(args),
    }

    if (!existing) {
      dedup.set(name, candidate)
      continue
    }
    if (candidate.description && !existing.description) {
      existing.description = candidate.description
    }
    if (candidate.help_text && !existing.help_text) {
      existing.help_text = candidate.help_text
    }
    if (!existing.args && candidate.args) {
      existing.args = candidate.args
      existing.structuredArgs = candidate.structuredArgs
    }
    if (!existing.source_file && candidate.source_file) {
      existing.source_file = candidate.source_file
      existing.source_line = candidate.source_line
    }
    if (candidate.aliases.length > 0) {
      existing.aliases = Array.from(new Set([...existing.aliases, ...candidate.aliases]))
    }
    if (candidate.is_hidden === 1) {
      existing.is_hidden = 1
    }
    if (candidate.is_deprecated === 1) {
      existing.is_deprecated = 1
    }
    if (candidate.is_experimental === 1) {
      existing.is_experimental = 1
    }
  }

  for (const filePath of listCommandSourceFiles(root)) {
    let parsed = moduleCache.get(filePath)
    if (!parsed) {
      parsed = parseModuleExports(filePath)
      moduleCache.set(filePath, parsed)
    }
    for (const parsedCommand of parsed.values()) {
      if (!parsedCommand.isLikelyCommand) {
        continue
      }
      let name = parsedCommand.name
      if (!name || name === 'stub') {
        name = fallbackNameFromRef('default', filePath)
      }
      if (!name) {
        continue
      }
      name = canonicalizeName(name, helpNames)
      const sourceNode = createSourceFile(filePath)
      const nameProp = getObjectProperty(parsedCommand.objectNode, 'name')
      const sourceLine = toSourceLine(
        sourceNode,
        nameProp?.getStart(sourceNode) ?? parsedCommand.objectNode.getStart(sourceNode),
      )
      const sourceFile = relative(root, filePath)
      const resolvedDescription =
        parsedCommand.description ??
        helpDescriptions.get(name) ??
        `Slash command /${name}`
      const textProbe = `${resolvedDescription} ${parsedCommand.helpText ?? ''}`.toLowerCase()
      const candidate: DiscoveredCommand = {
        name,
        description: resolvedDescription,
        help_text: parsedCommand.helpText,
        args: parsedCommand.args,
        source_file: sourceFile,
        source_line: sourceLine,
        category: inferCategoryFromSourceFile(sourceFile),
        is_hidden: parsedCommand.isHidden,
        is_deprecated: textProbe.includes('deprecated') ? 1 : 0,
        is_experimental: textProbe.includes('experimental') ? 1 : 0,
        aliases: [...parsedCommand.aliases],
        structuredArgs: parseStructuredArgs(parsedCommand.args),
      }
      const existing = dedup.get(name)
      if (!existing) {
        dedup.set(name, candidate)
        continue
      }
      if (candidate.description && !existing.description) existing.description = candidate.description
      if (candidate.help_text && !existing.help_text) existing.help_text = candidate.help_text
      if (candidate.args && !existing.args) {
        existing.args = candidate.args
        existing.structuredArgs = candidate.structuredArgs
      }
      if (candidate.aliases.length > 0) {
        existing.aliases = Array.from(new Set([...existing.aliases, ...candidate.aliases]))
      }
      if (
        existing.source_file === COMMANDS_FILE &&
        candidate.source_file !== COMMANDS_FILE
      ) {
        existing.source_file = candidate.source_file
        existing.source_line = candidate.source_line
        existing.category = candidate.category
      }
      if (candidate.is_hidden === 1) existing.is_hidden = 1
      if (candidate.is_deprecated === 1) existing.is_deprecated = 1
      if (candidate.is_experimental === 1) existing.is_experimental = 1
    }
  }

  const commands = Array.from(dedup.values()).sort((a, b) => a.name.localeCompare(b.name))
  for (const command of commands) {
    if (!registryNames.has(command.name)) {
      registryNames.add(command.name)
    }
  }
  const missingFromRegistry = Array.from(helpNames).filter(name => !registryNames.has(name)).sort()
  const missingFromHelp = Array.from(registryNames).filter(name => !helpNames.has(name)).sort()

  return {
    commands,
    registryNames,
    helpNames,
    missingFromRegistry,
    missingFromHelp,
  }
}
