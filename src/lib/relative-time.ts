import { lang, t } from '../i18n'

const DAY_MS = 24 * 60 * 60 * 1000

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

export function formatLastOpened(iso: string, now: Date = new Date()): string {
  const then = new Date(iso)
  const dayDiff = Math.round((startOfDay(now) - startOfDay(then)) / DAY_MS)
  if (dayDiff === 0) {
    const time = then
      .toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit' })
      .toLowerCase()
    return t('today, {time}', { time })
  }
  if (dayDiff === 1) return t('yesterday')
  if (dayDiff <= 6) return then.toLocaleDateString(lang, { weekday: 'long' })
  return then.toLocaleDateString(lang, { month: 'short', day: 'numeric' })
}
