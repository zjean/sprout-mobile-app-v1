import { useState, type ReactNode } from 'react'
import { ErrBox } from '../../components/chrome'
import { FEED_TYPE_OPTIONS, type BabyConfig } from '../../services/wizard'
import WizFrame from './WizFrame'
import { t } from '../../i18n'

const hhmm = (v: string) => /^\d{2}:\d{2}$/.test(v)

export default function Step3Baby({
  busy, error, onComplete,
}: {
  busy: boolean
  error: ReactNode | null
  onComplete: (baby: BabyConfig) => void
}) {
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [birthDate, setBirthDate] = useState('')
  const [gender, setGender] = useState<'' | 'MALE' | 'FEMALE'>('')
  const [feedWarningTime, setFeedWarningTime] = useState('02:00')
  const [diaperWarningTime, setDiaperWarningTime] = useState('03:00')
  const [feedTimerFrom, setFeedTimerFrom] = useState<'start' | 'end'>('start')
  const [feeds, setFeeds] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(FEED_TYPE_OPTIONS.map(o => [o.category, true])),
  )

  const ok3 =
    firstName.trim() !== '' &&
    lastName.trim() !== '' &&
    birthDate !== '' &&
    gender !== '' &&
    hhmm(feedWarningTime) &&
    hhmm(diaperWarningTime)

  function submit() {
    if (gender === '') return
    onComplete({
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      birthDate,
      gender,
      feedWarningTime,
      diaperWarningTime,
      feedTimerFrom,
      feedTimerCategories: FEED_TYPE_OPTIONS.filter(o => feeds[o.category]).map(o => o.category),
    })
  }

  return (
    <WizFrame
      step={3}
      savedNote={t('Security saved')}
      title={t('Add your baby.')}
      intro={t('Now the star of the book. You can change any of this later.')}
      footer={
        <button className="m-btn" disabled={!ok3 || busy} onClick={submit}>
          {busy ? t('Planting your sprout…') : t('Complete setup')}
        </button>
      }
    >
      <div className="f-grid">
        <div className="f-2" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <div>
            <label className="fl" htmlFor="wzBF">{t('First name')}</label>
            <input className="fi" id="wzBF" placeholder={t('Jackson')} value={firstName} onChange={e => setFirstName(e.target.value)} />
          </div>
          <div>
            <label className="fl" htmlFor="wzBL">{t('Last name')}</label>
            <input className="fi" id="wzBL" placeholder={t('Sprout')} value={lastName} onChange={e => setLastName(e.target.value)} />
          </div>
        </div>
        <div className="f-2" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <div>
            <label className="fl" htmlFor="wzDob">{t('Birth date')}</label>
            <input className="fi" id="wzDob" type="date" value={birthDate} onChange={e => setBirthDate(e.target.value)} />
          </div>
          <div>
            <label className="fl" htmlFor="wzGen">{t('Gender')}</label>
            <select
              className="fi" id="wzGen" value={gender}
              onChange={e => setGender(e.target.value as '' | 'MALE' | 'FEMALE')}
            >
              <option value="">{t('Choose…')}</option>
              <option value="MALE">{t('Boy')}</option>
              <option value="FEMALE">{t('Girl')}</option>
            </select>
          </div>
        </div>
        <div className="fgroup">
          <b>{t('Gentle nudges')}</b>
          <p className="fh">{t('Sprout Track quietly warns whoever’s on duty when it’s been this long. Format: hh:mm.')}</p>
          <div className="f-2" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div>
              <label className="fl" htmlFor="wzFeed">{t('Since last feed')}</label>
              <input className="fi" id="wzFeed" placeholder="02:00" value={feedWarningTime} onChange={e => setFeedWarningTime(e.target.value)} />
              {feedWarningTime && !hhmm(feedWarningTime) && <p className="fi-err">{t('Use hh:mm, like {example}.', { example: '02:00' })}</p>}
            </div>
            <div>
              <label className="fl" htmlFor="wzDiap">{t('Since last diaper')}</label>
              <input className="fi" id="wzDiap" placeholder="03:00" value={diaperWarningTime} onChange={e => setDiaperWarningTime(e.target.value)} />
              {diaperWarningTime && !hhmm(diaperWarningTime) && <p className="fi-err">{t('Use hh:mm, like {example}.', { example: '03:00' })}</p>}
            </div>
          </div>
        </div>
        <div>
          <label className="fl" htmlFor="wzFrom">{t('Feed timer counts from')}</label>
          <select
            className="fi" id="wzFrom" value={feedTimerFrom}
            onChange={e => setFeedTimerFrom(e.target.value as 'start' | 'end')}
          >
            <option value="start">{t('Start of feeding')}</option>
            <option value="end">{t('End of feeding')}</option>
          </select>
        </div>
        <div>
          <label className="fl">{t('Which feeds reset the timer?')}</label>
          <div style={{ display: 'grid', gap: 8, marginTop: 4 }}>
            {FEED_TYPE_OPTIONS.map(o => (
              <label className="fcheck" key={o.category}>
                <input
                  type="checkbox" checked={feeds[o.category]}
                  onChange={e => setFeeds(v => ({ ...v, [o.category]: e.target.checked }))}
                />
                <span>{o.label}</span>
              </label>
            ))}
          </div>
        </div>
        {error && <ErrBox>{error}</ErrBox>}
      </div>
    </WizFrame>
  )
}
