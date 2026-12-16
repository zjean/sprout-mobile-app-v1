import { t } from '../i18n'

export function BioCheck({
  checked, onChange, what = 'PIN',
}: { checked: boolean; onChange: (v: boolean) => void; what?: string }) {
  return (
    <label className="fcheck">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span><b>{t('Unlock with Face ID next time')}</b><small>{what === 'password' ? t('Your password lives in this phone’s secure keychain - a glance opens the book.') : t('Your PIN lives in this phone’s secure keychain - a glance opens the book.')}</small></span>
    </label>
  )
}
