import { z } from 'zod'
import type { DesktopSettingsDocument } from './settings-file.ts'
import type { PlatformBounds } from './platform-view.ts'

const scaleSchema = z.number().positive()

export function wodeResolveUiScale(document: DesktopSettingsDocument | undefined, path: string): number {
  if (document?.uiScale === undefined) return 1
  const scale = scaleSchema.safeParse(document.uiScale)
  if (!scale.success) {
    try { console.warn(`desktop settings: ${path}: ignoring invalid uiScale`) } catch (_logError) {
      // Invalid uiScale falls back to 1 even when diagnostic output is unavailable.
    }
    return 1
  }
  return Math.min(5, Math.max(0.25, scale.data))
}

export function wodePlatformBounds(
  value: unknown,
  zoomFactor: number,
  validate: (value: unknown) => PlatformBounds,
): PlatformBounds {
  const validated = validate(value)
  if (zoomFactor === 1) return validated
  const row = value as Record<keyof PlatformBounds, number>
  return {
    x: Math.round(row.x * zoomFactor),
    y: Math.round(row.y * zoomFactor),
    width: Math.round(row.width * zoomFactor),
    height: Math.round(row.height * zoomFactor),
  }
}
