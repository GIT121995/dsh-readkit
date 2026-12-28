// ------------------------------------------------------------ 阅读外观偏好
const THEME_VALUES = ['paper', 'white', 'night', 'green'] as const
type Theme = typeof THEME_VALUES[number]
const FONT_SCALE_STEPS = [0.85, 0.92, 1, 1.1, 1.22]
const PARAGRAPH_GAP_STEPS = [0.55, 0.8, 1.05, 1.35, 1.7]
const FONT_LABEL_KEYS: LabelKey[] = [
  'appearance.fontXs', 'appearance.fontS', 'appearance.fontM', 'appearance.fontL', 'appearance.fontXl',
]
const GAP_LABEL_KEYS: LabelKey[] = [
  'appearance.gapXs', 'appearance.gapS', 'appearance.gapM', 'appearance.gapL', 'appearance.gapXl',
]
const STANDARD_STEP = 2
const readStorage = (key: string) => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return ''
    return String(window.localStorage.getItem(key) ?? '')
  } catch { return '' }
}
const writeStorage = (key: string, value: string | number) => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) window.localStorage.setItem(key, String(value))
  } catch { /* 隐私模式或存储被禁用时只影响记忆，不影响阅读 */ }
}
const storedTheme = (): Theme | '' => {
  const value = readStorage('readkit.theme')
  return THEME_VALUES.find(theme => theme === value) ?? ''
}
const storedStep = (key: string, steps: number[]) => {
  const raw = readStorage(key)
  if (!raw) return STANDARD_STEP
  const value = Number(raw)
  if (!Number.isFinite(value)) return STANDARD_STEP
  let best = STANDARD_STEP
  let distance = Number.POSITIVE_INFINITY
  steps.forEach((step, index) => {
    const next = Math.abs(step - value)
    if (next < distance) { best = index; distance = next }
  })
  return best
}
const hostIsDark = () => {
  try {
    return typeof document !== 'undefined' && Boolean(document.body && document.body.hasAttribute('data-ds-dark-theme'))
  } catch { return false }
}
const useHostDark = () => {
  const [dark, setDark] = useState(hostIsDark)
  useEffect(() => {
    if (typeof document === 'undefined' || !document.body) return undefined
    const sync = () => setDark(hostIsDark())
    sync()
    let observer: MutationObserver | null = null
    try {
      observer = new MutationObserver(sync)
      observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    } catch { observer = null }
    return () => { if (observer) observer.disconnect() }
  }, [])
  return dark
}
