import { afterEach, expect, it, vi } from 'vitest'
import { ensureWidgetKey, installId, type WidgetConfig, type WidgetKeyDeps } from './widget-key'
import type { ServerEntry } from './server-registry'

const entry: ServerEntry = {
  id: 'srv1', baseUrl: 'https://x.com', familySlug: 'smith', familyName: 'Smith',
  deploymentMode: 'selfhosted', authType: 'SYSTEM', lastUsedAt: null, isDefault: true,
}
const minted = { key: 'st_live_x', caretakerName: 'Sam', babies: [{ id: 'b1', firstName: 'Noor' }] }

function fakeDeps(o: { stored?: Partial<WidgetConfig> | null; post?: WidgetKeyDeps['post']; available?: boolean } = {}) {
  return {
    available: o.available ?? true,
    get: vi.fn(async () => o.stored ?? null) as unknown as WidgetKeyDeps['get'],
    save: vi.fn(async () => {}),
    post: vi.fn(o.post ?? (async () => minted)),
    timeoutMs: 3000,
    platform: 'Android',
    installId: async () => 'a1b2c3',
  } satisfies WidgetKeyDeps
}

afterEach(() => vi.useRealTimers())

it('mints and saves a key on first connect to a server', async () => {
  const deps = fakeDeps()
  await ensureWidgetKey(entry, 'jwt', deps)
  expect(deps.post).toHaveBeenCalledWith('https://x.com/api/device-keys', { deviceName: 'Android · a1b2c3' }, 'jwt')
  expect(deps.save).toHaveBeenCalledWith({
    serverId: 'srv1', baseUrl: 'https://x.com', key: 'st_live_x', babyId: 'b1', babyName: 'Noor', caretakerName: 'Sam',
  })
})

it('does nothing when the native plugin is unavailable', async () => {
  const deps = fakeDeps({ available: false })
  await ensureWidgetKey(entry, 'jwt', deps)
  expect(deps.get).not.toHaveBeenCalled()
  expect(deps.post).not.toHaveBeenCalled()
})

it('does nothing when a key for this server is already stored', async () => {
  const deps = fakeDeps({ stored: { serverId: 'srv1', key: 'k' } })
  await ensureWidgetKey(entry, 'jwt', deps)
  expect(deps.post).not.toHaveBeenCalled()
})

it('re-mints when the stored key is marked invalid', async () => {
  const deps = fakeDeps({ stored: { serverId: 'srv1', invalid: true } })
  await ensureWidgetKey(entry, 'jwt', deps)
  expect(deps.post).toHaveBeenCalled()
  expect(deps.save).toHaveBeenCalled()
})

it('re-mints when the stored key belongs to another server', async () => {
  const deps = fakeDeps({ stored: { serverId: 'other' } })
  await ensureWidgetKey(entry, 'jwt', deps)
  expect(deps.save).toHaveBeenCalled()
})

it('never throws and never saves on network error, 403, or no babies', async () => {
  for (const post of [
    async () => { throw new Error('net') },
    async () => null,
    async () => ({ ...minted, babies: [] }),
  ] as WidgetKeyDeps['post'][]) {
    const deps = fakeDeps({ post })
    await expect(ensureWidgetKey(entry, 'jwt', deps)).resolves.toBeUndefined()
    expect(deps.save).not.toHaveBeenCalled()
  }
})

it('gives up after 3000 ms', async () => {
  vi.useFakeTimers()
  const deps = fakeDeps({ post: () => new Promise(() => {}) })
  let done = false
  const p = ensureWidgetKey(entry, 'jwt', deps).then(() => { done = true })
  await vi.advanceTimersByTimeAsync(2999)
  expect(done).toBe(false)
  await vi.advanceTimersByTimeAsync(2)
  await p
  expect(done).toBe(true)
  expect(deps.save).not.toHaveBeenCalled()
})

it('reuses one persisted install id and gives separate installs different ids', async () => {
  localStorage.clear()
  const a = await installId()
  expect(a).toMatch(/^[0-9a-f]{6}$/)
  expect(await installId()).toBe(a)
  localStorage.clear() // a second phone has its own storage
  expect(await installId()).not.toBe(a)
})
