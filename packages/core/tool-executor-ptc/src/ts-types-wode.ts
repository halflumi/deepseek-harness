import { isJsonSchemaRecord, isPlainJsonArray } from '@deepseek-ai/dsh-tools'
import type { JsonSchemaNode, JsonSchemaScalar, JsonSchemaType } from '@deepseek-ai/dsh-tools'

const UNSUPPORTED = ['$ref', '$dynamicRef', 'allOf', 'not', 'if', 'then', 'else', 'prefixItems'] as const

function scalarTypeOf(value: unknown): Exclude<JsonSchemaType, 'object' | 'array' | 'integer'> | undefined {
  if (value === null) return 'null'
  if (typeof value === 'string') return 'string'
  if (typeof value === 'boolean') return 'boolean'
  if (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)) return 'number'
  return undefined
}

function parseTypes(raw: unknown): JsonSchemaType[] | 'absent' | 'invalid' {
  if (raw === undefined) return 'absent'
  const list = typeof raw === 'string' ? [raw] : isPlainJsonArray(raw) && raw.length > 0 ? raw : undefined
  if (list === undefined) return 'invalid'
  const out: JsonSchemaType[] = []
  for (const item of list) {
    if (item !== 'object' && item !== 'array' && item !== 'string' && item !== 'number'
      && item !== 'integer' && item !== 'boolean' && item !== 'null') return 'invalid'
    if (!out.includes(item)) out.push(item)
  }
  return out
}

function finishUnion(branches: readonly JsonSchemaNode[], description?: string): JsonSchemaNode {
  const seen = new Set<string>()
  const unique = branches.filter((b) => {
    const k = Object.keys(b)
    const tag = k.length === 0 ? '*' : k.length === 1 && k[0] === 'type' ? String(b.type) : undefined
    if (tag === undefined || !seen.has(tag)) { if (tag !== undefined) seen.add(tag); return true }
    return false
  })
  const desc = description === undefined ? {} : { description }
  return unique.length === 1 ? { ...desc, ...unique[0] } : { ...desc, oneOf: unique }
}

function scalarBranches(
  node: Record<string, unknown>,
  scalars: readonly Exclude<JsonSchemaType, 'object' | 'array'>[],
  typed: boolean,
): JsonSchemaNode[] | undefined {
  const matches = (t: JsonSchemaType, v: JsonSchemaScalar): boolean =>
    t === 'integer' ? typeof v === 'number' && Number.isInteger(v) : scalarTypeOf(v) === t
  if (Object.hasOwn(node, 'const')) {
    const kind = scalarTypeOf(node.const)
    if (kind === undefined) return undefined
    const value = node.const as JsonSchemaScalar
    if ((typed && !scalars.some(t => matches(t, value)))
      || (Object.hasOwn(node, 'enum') && (!isPlainJsonArray(node.enum) || !node.enum.includes(value)))) return undefined
    return [{ type: kind, const: value }]
  }
  if (!Object.hasOwn(node, 'enum')) return scalars.map(type => ({ type }))
  if (!isPlainJsonArray(node.enum) || node.enum.length === 0) return undefined
  const grouped = new Map<Exclude<JsonSchemaType, 'object' | 'array' | 'integer'>, JsonSchemaScalar[]>()
  for (const entry of node.enum) {
    const kind = scalarTypeOf(entry)
    if (kind === undefined) return undefined
    const value = entry as JsonSchemaScalar
    if (typed && !scalars.some(t => matches(t, value))) return undefined
    const list = grouped.get(kind) ?? []
    if (!list.includes(value)) list.push(value)
    grouped.set(kind, list)
  }
  const out: JsonSchemaNode[] = [...grouped].map(([type, values]) => ({ type, enum: values }))
  for (const t of scalars) if (!grouped.has(t === 'integer' ? 'number' : t)) out.push({ type: t })
  return out
}

export function wodeNormalizeJsonSchema(schema: unknown): JsonSchemaNode | undefined {
  type Task =
    | { kind: 'enter'; node: unknown; req?: readonly string[]; root: boolean }
    | { kind: 'leave'; node: object }
    | { kind: 'done'; count: number; build: (children: JsonSchemaNode[]) => JsonSchemaNode }
  const tasks: Task[] = [{ kind: 'enter', node: schema, root: true }]
  const results: JsonSchemaNode[] = []
  const active = new Set<object>()

  for (let task = tasks.pop(); task !== undefined; task = tasks.pop()) {
    if (task.kind === 'leave') { active.delete(task.node); continue }
    if (task.kind === 'done') {
      results.push(task.build(task.count > 0 ? results.splice(results.length - task.count, task.count) : []))
      continue
    }
    const { node, root } = task
    if (!isJsonSchemaRecord(node) || active.has(node)) return undefined
    if (Object.hasOwn(node, 'description') && typeof node.description !== 'string') return undefined
    const description = typeof node.description === 'string' ? node.description : undefined
    const ownReq = Object.hasOwn(node, 'required')
      ? (isPlainJsonArray(node.required) && node.required.every((k): k is string => typeof k === 'string') ? node.required : undefined)
      : []
    if (ownReq === undefined) return undefined
    const mergedReq = [...new Set([...(task.req ?? []), ...ownReq])]
    const parsed = parseTypes(Object.hasOwn(node, 'type') ? node.type : undefined)
    if (parsed === 'invalid') return undefined

    if (UNSUPPORTED.some(key => Object.hasOwn(node, key))) {
      if (root) return undefined
      results.push(description === undefined ? {} : { description })
      continue
    }

    const hasOneOf = Object.hasOwn(node, 'oneOf')
    const hasAnyOf = Object.hasOwn(node, 'anyOf')
    if (hasOneOf && hasAnyOf) return undefined
    if (hasOneOf || hasAnyOf) {
      const raw = hasOneOf ? node.oneOf : node.anyOf
      if (!isPlainJsonArray(raw) || raw.length === 0) return undefined
      const extra = parsed !== 'absent' && parsed.includes('null') ? [{ type: 'null' as const }] : []
      active.add(node)
      tasks.push({ kind: 'leave', node }, { kind: 'done', count: raw.length, build: ch => finishUnion([...ch, ...extra], description) })
      for (let i = raw.length - 1; i >= 0; i--) tasks.push({ kind: 'enter', node: raw[i], req: mergedReq, root: false })
      continue
    }

    const hasProps = Object.hasOwn(node, 'properties')
    const hasAdd = Object.hasOwn(node, 'additionalProperties')
    const hasItems = Object.hasOwn(node, 'items')
    if ((hasProps && !isJsonSchemaRecord(node.properties))
      || (hasAdd && typeof node.additionalProperties !== 'boolean' && !isJsonSchemaRecord(node.additionalProperties))
      || (hasItems && !isJsonSchemaRecord(node.items))) return undefined

    const types: JsonSchemaType[] = parsed !== 'absent' ? parsed
      : (hasProps || hasAdd || mergedReq.length > 0) ? ['object'] : hasItems ? ['array'] : []
    const scalars = types.filter((t): t is Exclude<JsonSchemaType, 'object' | 'array'> => t !== 'object' && t !== 'array')
    const hasObj = types.includes('object')
    const hasArr = types.includes('array')
    if (((hasProps || hasAdd || ownReq.length > 0) && !hasObj) || (hasItems && !hasArr)) return undefined

    const extra = (hasObj || hasArr)
      ? (Object.hasOwn(node, 'const') ? undefined : scalars.map(type => ({ type })))
      : scalarBranches(node, scalars, types.length > 0)
    if (extra === undefined) return undefined

    if (!hasObj && !hasArr) {
      results.push(extra.length === 0 ? (description === undefined ? {} : { description }) : finishUnion(extra, description))
      continue
    }
    if (hasObj && hasArr) {
      results.push(finishUnion([{ type: 'object' }, { type: 'array' }, ...extra], description))
      continue
    }
    active.add(node)
    tasks.push({ kind: 'leave', node })
    if (hasArr) {
      if (!hasItems) { results.push(finishUnion([{ type: 'array' }, ...extra], description)); continue }
      tasks.push(
        { kind: 'done', count: 1, build: ([items]) => finishUnion([{ type: 'array', ...(items === undefined ? {} : { items }) }, ...extra], description) },
        { kind: 'enter', node: node.items, root: false },
      )
      continue
    }
    const rawProps = hasProps ? (node.properties as Record<string, unknown>) : {}
    const entries = Object.entries(rawProps)
    if (ownReq.some(k => !Object.hasOwn(rawProps, k))) return undefined
    const required = mergedReq.filter(k => Object.hasOwn(rawProps, k))
    const closed = node.additionalProperties === false
    const addSchema = hasAdd && typeof node.additionalProperties !== 'boolean'
    tasks.push({
      kind: 'done',
      count: entries.length + (addSchema ? 1 : 0),
      build: (ch) => {
        const properties = Object.fromEntries(entries.map(([k], i) => [k, ch[i] ?? {}]))
        const obj: JsonSchemaNode = {
          type: 'object',
          ...(entries.length > 0 ? { properties } : {}),
          ...(required.length > 0 ? { required } : {}),
          ...(closed ? { additionalProperties: false } : {}),
        }
        return finishUnion([obj, ...extra], description)
      },
    })
    if (addSchema) tasks.push({ kind: 'enter', node: node.additionalProperties, root: false })
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]
      if (entry !== undefined) tasks.push({ kind: 'enter', node: entry[1], root: false })
    }
  }
  return results[0]
}
