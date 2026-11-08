import type { Context } from '@deepseek-ai/cordis'

export const wodePackageBaseUrl: unique symbol = Symbol.for('wode.workspace-package-base-url')

declare module '@deepseek-ai/cordis' {
  interface Context {
    [wodePackageBaseUrl]?: string
  }
}

export function wodePluginImportBaseUrl(ctx: Context, name: string, baseUrl: string | undefined): string | undefined {
  if (name.startsWith('.') || name.startsWith('/') || name.startsWith('\\')
    || name.startsWith('#') || name.includes(':')) return baseUrl
  return ctx[wodePackageBaseUrl] ?? baseUrl
}
