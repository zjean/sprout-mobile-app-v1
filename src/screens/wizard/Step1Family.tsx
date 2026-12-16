import { useEffect, useState, type ReactNode } from 'react'
import { ErrBox } from '../../components/chrome'
import { Ic } from '../../components/Icons'
import { slugify, validateSlug } from '../../lib/slug'
import { checkSlugAvailability, suggestSlug } from '../../services/wizard'
import WizFrame from './WizFrame'
import { t } from '../../i18n'

export interface Step1Deps {
  checkSlugAvailability: typeof checkSlugAvailability
  suggestSlug: typeof suggestSlug
}

const defaultDeps = (): Step1Deps => ({ checkSlugAvailability, suggestSlug })


type SlugStatus = 'idle' | 'checking' | 'free' | 'blocked'

export default function Step1Family({
  base, busy, error, onCancel, onNext, deps: depsOverride,
}: {
  base: string
  busy: boolean
  error: ReactNode | null
  onCancel: () => void
  onNext: (args: { name: string; slug: string }) => void
  deps?: Partial<Step1Deps>
}) {
  const [deps] = useState<Step1Deps>(() => ({ ...defaultDeps(), ...depsOverride }))
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [slugStatus, setSlugStatus] = useState<SlugStatus>('idle')
  const [slugMsg, setSlugMsg] = useState<ReactNode>(null)

  // Debounced availability check: client-side pattern/reserved-word validation runs first
  // (no network round-trip for obviously-bad input), then a 500ms-debounced server check.
  useEffect(() => {
    if (!slug) {
      setSlugStatus('idle')
      setSlugMsg(null)
      return
    }
    const clientCheck = validateSlug(slug)
    if (!clientCheck.ok) {
      setSlugStatus('blocked')
      setSlugMsg(clientCheck.error)
      return
    }
    setSlugStatus('checking')
    let cancelled = false
    const id = setTimeout(() => {
      deps
        .checkSlugAvailability(base, slug)
        .then(result => {
          if (cancelled) return
          if (result === 'free') {
            setSlugStatus('free')
            setSlugMsg(null)
          } else if (result === 'taken') {
            setSlugStatus('blocked')
            setSlugMsg(<>{t('Another family already lives at')} <b>/{slug}</b> {t('- try a different one.')}</>)
          } else {
            setSlugStatus('blocked')
            setSlugMsg(t('That link isn’t available - try another.'))
          }
        })
        .catch(() => {
          if (cancelled) return
          setSlugStatus('blocked')
          setSlugMsg(t('Can’t reach that server. Check the address and your connection.'))
        })
    }, 500)
    return () => {
      cancelled = true
      clearTimeout(id)
    }
  }, [slug, base, deps])

  function nameChange(v: string) {
    setName(v)
    if (!slugTouched) setSlug(slugify(v))
  }

  function slugChange(v: string) {
    setSlug(v.toLowerCase().replace(/\s+/g, '-'))
    setSlugTouched(true)
  }

  async function regen() {
    setSlugTouched(true)
    const suggestion = await deps.suggestSlug(base)
    setSlug(suggestion ?? `${slugify(name) || 'sprout'}-${Math.floor(100 + Math.random() * 900)}`)
  }

  const ok1 = name.trim() !== '' && slugStatus === 'free'

  return (
    <WizFrame
      step={1}
      title={t('Create your family.')}
      intro={t('Your account is planted - now let’s make the page everyone will share.')}
      footer={
        <>
          <button className="m-btn ghost" disabled={busy} onClick={onCancel}>{t('Cancel')}</button>
          <button className="m-btn" disabled={!ok1 || busy} onClick={() => onNext({ name: name.trim(), slug })}>
            {busy ? t('Saving your family…') : t('Next')}
          </button>
        </>
      }
    >
      <div className="f-grid">
        <div>
          <label className="fl" htmlFor="wzName">{t('What’s your family’s name?')}</label>
          <input
            className="fi" id="wzName" placeholder={t('The Sprout Family')} value={name}
            onChange={e => nameChange(e.target.value)}
          />
        </div>
        <div>
          <label className="fl" htmlFor="wzSlug">{t('Family link')}</label>
          <div className="slug-row">
            <input
              className="fi" id="wzSlug" autoCapitalize="none" spellCheck={false} placeholder="family-url"
              value={slug} onChange={e => slugChange(e.target.value)}
            />
            <button type="button" title={t('Suggest another')} aria-label={t('Suggest another link')} onClick={() => void regen()}>
              <Ic id="i-refresh" s={18} />
            </button>
          </div>
          <p className="fh slug-note">
            {t('Your family will live at')} <code>sprout-track.com/{slug || 'your-family-url'}</code>{' '}
            {t('- lowercase letters, numbers, and hyphens.')}
          </p>
        </div>
        {error ? (
          <ErrBox>{error}</ErrBox>
        ) : slugStatus === 'checking' ? (
          <div className="slug-checking">
            <span className="dots" style={{ margin: 0 }}><i></i><i></i><i></i></span>
            {t('Checking if that link is free…')}
          </div>
        ) : slugStatus === 'free' ? (
          <div className="slug-ok">
            <Ic id="i-check" s={15} />
            <span><code>/{slug}</code> {t('is free - it’s yours.')}</span>
          </div>
        ) : slugStatus === 'blocked' ? (
          <ErrBox>{slugMsg}</ErrBox>
        ) : null}
      </div>
    </WizFrame>
  )
}
