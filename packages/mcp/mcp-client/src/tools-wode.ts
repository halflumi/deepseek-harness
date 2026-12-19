export function wodeStructuredContentText(
  content: readonly unknown[],
  structuredContent: unknown,
  redact?: (text: string) => string,
): string | undefined {
  return content.length === 0 && structuredContent !== undefined
    ? JSON.stringify(redact === undefined ? structuredContent : redactJson(structuredContent, redact))
    : undefined
}

function redactJson(value: unknown, redact: (text: string) => string): unknown {
  if (typeof value === 'string') return redact(value)
  if (Array.isArray(value)) return value.map(item => redactJson(item, redact))
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [redact(key), redactJson(item, redact)]))
  }
  return value
}
