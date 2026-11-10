import { readdir, rm, rmdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { JsonlBackendTracker } from './storage.ts'
import { LEASE_FILENAME, type SessionWriteLease } from './lease.ts'
import { parseGenerationLogFilename } from './format.ts'

async function pruneEmptyDir(dir: string): Promise<void> {
  try {
    await rmdir(dir)
  } catch (_pruneError) {
    // Non-empty, missing, or concurrently occupied directories stay in place.
  }
}

export async function wodeDeleteSession(
  id: SessionId,
  tracker: JsonlBackendTracker,
  findLog: () => Promise<{ currentPath: string } | undefined>,
  acquireLease: (dir: string) => Promise<SessionWriteLease>,
  invalidate: () => void,
): Promise<void> {
  const handles = [...tracker.openHandles].filter(handle => handle.id === id)
  const closed = await Promise.allSettled(handles.map(handle => handle.close()))
  const failures: unknown[] = []
  for (const result of closed) {
    if (result.status === 'rejected') failures.push(result.reason)
  }
  if (failures.length > 0) throw new AggregateError(failures, `session "${id}": close before deletion failed`)
  tracker.claimWrite(id)
  let lease: SessionWriteLease | undefined
  let deletedDir: string | undefined
  try {
    invalidate()
    const selected = await findLog()
    if (selected === undefined) return
    const dir = dirname(selected.currentPath)
    lease = await acquireLease(dir)
    const generations: string[] = []
    for (const name of await readdir(dir)) {
      if (name === LEASE_FILENAME) continue
      if (parseGenerationLogFilename(name, 'none') !== undefined
        || parseGenerationLogFilename(name, 'zstd') !== undefined) {
        generations.push(name)
      } else {
        await rm(join(dir, name), { recursive: true, force: true })
      }
    }
    for (const name of generations) {
      await rm(join(dir, name), { recursive: true, force: true })
    }
    deletedDir = dir
  } finally {
    invalidate()
    try {
      await lease?.release()
    } finally {
      if (deletedDir !== undefined && process.platform === 'win32') {
        await pruneEmptyDir(deletedDir)
        await pruneEmptyDir(dirname(deletedDir))
      }
      tracker.releaseClaim(id)
    }
  }
}
