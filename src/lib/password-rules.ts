import { t } from '../i18n'

export const PW_REQS = [
  [t('8+ characters'), (p: string) => p.length >= 8],
  [t('A number'), (p: string) => /\d/.test(p)],
  [t('A lowercase letter'), (p: string) => /[a-z]/.test(p)],
  [t('A symbol'), (p: string) => /[!@#$%^&*()_+\-=\[\]{}|;:,.<>?]/.test(p)],
  [t('An uppercase letter'), (p: string) => /[A-Z]/.test(p)],
] as const

export function passwordMeetsRules(p: string): boolean {
  return PW_REQS.every(([, fn]) => fn(p))
}
