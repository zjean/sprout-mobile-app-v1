import nl from './nl.json'

// Every t('literal') in src/ has a Dutch entry, and nl.json holds nothing the code no longer uses.
const files = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.*'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

const used = new Set<string>()
for (const src of Object.values(files)) {
  for (const m of src.matchAll(/\bt\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g)) {
    used.add(m[2].replace(/\\(['"`\\])/g, '$1'))
  }
}

test('every t() string has a Dutch translation', () => {
  const missing = [...used].filter((k) => !(nl as Record<string, string>)[k])
  expect(missing).toEqual([])
})

test('nl.json has no unused keys', () => {
  expect(Object.keys(nl).filter((k) => !used.has(k))).toEqual([])
})

test('placeholders survive translation', () => {
  for (const [en, du] of Object.entries(nl as Record<string, string>)) {
    expect([en, (du.match(/\{\w+\}/g) ?? []).sort()]).toEqual([en, (en.match(/\{\w+\}/g) ?? []).sort()])
  }
})

test('a Dutch phone gets Dutch, with placeholders filled', async () => {
  vi.resetModules()
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('nl-NL')
  const { t } = await import('./index')
  expect(t('Cancel')).toBe('Annuleren')
  expect(t('Step {n} of {total}', { n: 2, total: 3 })).toBe('Stap 2 van 3')
  expect(t('not in the dictionary')).toBe('not in the dictionary')
  vi.restoreAllMocks()
})
