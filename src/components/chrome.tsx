import type { ReactNode } from 'react'
import { Ic } from './Icons'
import { t } from '../i18n'

export function Header({ title, onBack, right }: { title: string; onBack?: () => void; right?: ReactNode }) {
  return (
    <div className="m-hd">
      {onBack && (
        <button className="m-iconbtn" aria-label={t('Back')} onClick={onBack}><Ic id="i-back" s={20} /></button>
      )}
      <h1 style={onBack ? undefined : { paddingLeft: 8 }}>{title}</h1>
      {right}
    </div>
  )
}

/** Renders `text` with each `{placeholder}` replaced by `value` in bold, so translations can move it. */
export function Bold({ text, value }: { text: string; value: ReactNode }) {
  return <>{text.split(/\{\w+\}/).flatMap((part, i) => (i ? [<b key={i}>{value}</b>, part] : [part]))}</>
}

export function ErrBox({ children }: { children: ReactNode }) {
  return <div className="m-err" role="alert"><Ic id="i-alert" s={17} /><span>{children}</span></div>
}

export function WarnBox({ children }: { children: ReactNode }) {
  return <div className="m-warn"><Ic id="i-alert" s={17} /><span>{children}</span></div>
}
