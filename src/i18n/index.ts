import nl from './nl.json'

// The English text is the key (gettext style): a missing translation falls back to English.
const dicts: Record<string, Record<string, string>> = { nl }

export const lang = (typeof navigator !== 'undefined' ? navigator.language : 'en').slice(0, 2).toLowerCase()
const dict = dicts[lang] ?? {}

/** Translate `en`, filling `{name}` placeholders from `vars`. */
export function t(en: string, vars?: Record<string, string | number>): string {
  let out = dict[en] || en
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v))
  return out
}
