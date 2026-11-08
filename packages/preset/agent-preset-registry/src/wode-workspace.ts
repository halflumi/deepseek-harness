import { readdir, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join, parse } from 'node:path'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { pathToFileURL } from 'node:url'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import type { Context } from '@deepseek-ai/cordis'
import { wodePackageBaseUrl } from '@deepseek-ai/cordis-plugin-loader'
import { entryListProblem, type PresetDefinition } from './definition.ts'
import { wodePresetConfig } from './wode-config.ts'

function wodeAbsoluteRoot(root: string): boolean {
  return isAbsolute(root) && (process.platform !== 'win32' || parse(root).root.length > 1)
}

function wodeInvalid(id: string): never {
  throw new RemoteError('agent-preset/invalid', `Invalid workspace preset reference: ${id}`, { agentPreset: id, reason: 'Invalid workspace preset reference' })
}

export function wodeWorkspaceRef(root: string, id: string): string {
  return `workspace:${encodeURIComponent(root)}:${encodeURIComponent(id)}`
}

export function wodeParseWorkspaceRef(ref: string): { root: string; id: string } {
  const parts = ref.split(':')
  const [prefix, encodedRoot, encodedId] = parts
  if (parts.length !== 3 || prefix !== 'workspace' || encodedRoot === undefined || encodedId === undefined) return wodeInvalid(ref)
  let root: string
  let id: string
  try {
    root = decodeURIComponent(encodedRoot)
    id = decodeURIComponent(encodedId)
  } catch (error) {
    if (error instanceof URIError) return wodeInvalid(ref)
    throw error
  }
  if (!wodeAbsoluteRoot(root) || !id.trim() || wodeWorkspaceRef(root, id) !== ref
    || (process.platform === 'win32' && root !== root.toLowerCase())) return wodeInvalid(ref)
  return { root, id }
}

export async function wodeCanonicalRoot(root: string): Promise<string> {
  if (!wodeAbsoluteRoot(root)) return wodeInvalid(root)
  const canonical = await realpath(root)
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical
}

interface Source {
  text: string
  config?: PresetDefinition
  id?: string
  broken?: string
}
interface Workspace<R> {
  sources: Map<string, Source>
  records: Map<string, R>
  members: Map<string, [Source, ...Source[]]>
  diagnostics: string[]
  pending: Promise<void>
}

export class WodeWorkspacePresets<R> {
  private readonly workspaces = new Map<string, Workspace<R>>()

  constructor(
    private readonly owner: Context,
    private readonly create: (config: PresetDefinition, context: Context, broken?: string) => Promise<R>,
    private readonly retire: (record: R) => Promise<void>,
  ) {}

  async reconcile(path: string): Promise<Workspace<R>> {
    return this.loadCanonical(await wodeCanonicalRoot(path))
  }

  async resolve(ref: string): Promise<Workspace<R>> {
    const { root } = wodeParseWorkspaceRef(ref)
    const canonical = await wodeCanonicalRoot(root)
    if (canonical !== root) throw new RemoteError('agent-preset/invalid', 'Workspace preset root is not canonical',
      { agentPreset: ref, reason: 'Workspace preset root is not canonical' })
    return this.loadCanonical(canonical)
  }

  private async loadCanonical(identity: string): Promise<Workspace<R>> {
    let workspace = this.workspaces.get(identity)
    if (workspace === undefined) {
      workspace = { sources: new Map(), records: new Map(), members: new Map(), diagnostics: [], pending: Promise.resolve() }
      this.workspaces.set(identity, workspace)
    }
    const current = workspace
    const pending = current.pending.then(() => this.refresh(current, identity))
    current.pending = pending.catch(() => undefined)
    await pending
    return current
  }

  private async refresh(workspace: Workspace<R>, root: string): Promise<void> {
    const directory = join(root, '.dsh', 'agents')
    let files: string[]
    try {
      files = (await readdir(directory, { withFileTypes: true }))
        .filter(entry => entry.isFile() && entry.name.endsWith('.yml')).map(entry => entry.name).sort()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      files = []
    }
    const sources = new Map<string, Source>()
    const groups = new Map<string, [Source, ...Source[]]>()
    const diagnostics: string[] = []
    for (const file of files) {
      const path = join(directory, file)
      const text = await readFile(path, 'utf8')
      let source = workspace.sources.get(path)
      if (source?.text !== text) {
        source = { text, ...(source?.id === undefined ? {} : { id: source.id }) }
        try {
          const value = parseEntryYaml(text)
          if (typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string' && value.id.trim()) {
            source.id = wodeWorkspaceRef(root, value.id)
          }
          const config = wodePresetConfig(value as PresetDefinition)
          if (!config.id.trim()) throw new Error('Preset id must not be empty')
          const problem = entryListProblem(config.plugins)
          if (problem !== undefined) throw new Error(problem)
          source.config = { ...config, id: wodeWorkspaceRef(root, config.id), name: config.name ?? config.id }
        } catch (error) {
          source.broken = `${path}: ${(error as Error).message}`
          this.owner.logger.warn(source.broken)
        }
      }
      sources.set(path, source)
      if (source.id === undefined) diagnostics.push(source.broken ?? `${path}: missing preset id`)
      else {
        const members = groups.get(source.id)
        groups.set(source.id, members === undefined ? [source] : [...members, source])
      }
    }
    for (const [id, record] of workspace.records) {
      const before = workspace.members.get(id)
      const after = groups.get(id)
      if (before?.length === after?.length && before?.every((source, index) => source === after?.[index])) continue
      workspace.records.delete(id)
      await this.retire(record)
    }
    for (const [id, members] of groups) {
      if (workspace.records.has(id)) continue
      const source = members[0]
      const broken = members.length > 1
        ? `${directory}: duplicate preset id ${id}` : source.broken
      const config = source.config ?? { id, name: wodeParseWorkspaceRef(id).id, plugins: [] }
      const record = await this.create(config, this.owner.extend({
        baseUrl: pathToFileURL(directory + '/').href,
        ...(this.owner.baseUrl === undefined ? {} : { [wodePackageBaseUrl]: this.owner.baseUrl }),
      }), broken)
      workspace.records.set(id, record)
    }
    workspace.sources = sources
    workspace.members = groups
    workspace.diagnostics = diagnostics
  }
}
