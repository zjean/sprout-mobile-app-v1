import { Capacitor, registerPlugin } from '@capacitor/core'
import { postJson } from '../lib/api-client'
import type { ServerEntry } from './server-registry'

export type WidgetConfig = {
  serverId: string
  baseUrl: string
  key: string
  babyId: string
  babyName: string
  caretakerName: string | null
  invalid?: boolean
}

export interface WidgetStorePlugin {
  get(): Promise<{ config: WidgetConfig | null }>
  save(config: WidgetConfig): Promise<void>
  clear(): Promise<void>
}

export const WidgetStore = registerPlugin<WidgetStorePlugin>('WidgetStore')

type Minted = { key: string; caretakerName: string | null; babies: { id: string; firstName: string }[] }

export interface WidgetKeyDeps {
  available: boolean
  get: () => Promise<WidgetConfig | null>
  save: (config: WidgetConfig) => Promise<void>
  /** Resolves the envelope's `data`, or null on a non-200 / malformed answer. */
  post: (url: string, body: unknown, jwt: string) => Promise<Minted | null>
  timeoutMs: number
  platform: string
}

function defaults(): WidgetKeyDeps {
  return {
    // The plugin only exists on Android for now; skipping here stops iOS minting (and revoking) a key every connect.
    available: Capacitor.isPluginAvailable('WidgetStore'),
    get: async () => (await WidgetStore.get()).config,
    save: config => WidgetStore.save(config),
    post: async (url, body, jwt) => {
      const res = await postJson(url, body, { token: jwt })
      const env = res.body as { success?: boolean; data?: Minted } | null
      return res.status === 200 && env?.success && env.data ? env.data : null
    },
    timeoutMs: 3000,
    platform: /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : 'Android',
  }
}

/** Never throws. Must finish before openUrl: the shell's JS dies at the handoff. */
export async function ensureWidgetKey(
  entry: ServerEntry,
  jwt: string,
  over: Partial<WidgetKeyDeps> = {},
): Promise<void> {
  const deps = { ...defaults(), ...over }
  if (!deps.available) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const work = (async () => {
    const stored = await deps.get()
    if (stored && stored.serverId === entry.id && !stored.invalid) return
    const minted = await deps.post(`${entry.baseUrl}/api/device-keys`, { deviceName: deps.platform }, jwt)
    const baby = minted?.babies[0]
    if (!minted || !baby) return
    await deps.save({
      serverId: entry.id, baseUrl: entry.baseUrl, key: minted.key,
      babyId: baby.id, babyName: baby.firstName, caretakerName: minted.caretakerName,
    })
  })().catch(() => {})
  const timeout = new Promise<void>(resolve => { timer = setTimeout(resolve, deps.timeoutMs) })
  await Promise.race([work, timeout])
  clearTimeout(timer)
}
