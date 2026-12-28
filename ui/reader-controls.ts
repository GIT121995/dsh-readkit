type RecentBook = LibraryBook & { history: PanelHistory }

function ResumeCard({ t, recent, onOpenBook }: {
  t: Translate, recent: RecentBook, onOpenBook(book: RecentBook, no: number): void
}) {
  const resume = recent.history.state
  if (resume.last === null) return null
  const no = resume.last
  const progress = Math.round((resume.positions[no]?.ratio || 0) * 100)
  return h('button', {
    type: 'button', className: 'rk-resume', 'data-readkit-resume': recent.id,
    onClick: () => onOpenBook(recent, no),
  },
    h('span', { className: 'rk-resume-label' }, t('reading.resume'), h(Icon, { name: 'chevronRight' })),
    h('span', { className: 'rk-book-title' }, recent.title),
    h('span', { className: 'rk-resume-sub' }, resume.title),
    h('span', { className: 'rk-book-meta' }, fill(t('reading.position'), { no: resume.last, percent: progress })),
    h('span', { className: 'rk-book-progress' },
      h('span', { className: 'rk-progress-fill', style: { width: progress + '%' } })),
  )
}

/** 插图本：在面板内用 sandbox iframe 只读展示，可返回章节或在新标签打开。 */
function IllustrationView({ t, edition, onBack }: {
  t: Translate, edition: { url?: string, title?: string }, onBack(): void
}) {
  const url = typeof edition?.url === 'string' ? edition.url : ''
  const title = typeof edition?.title === 'string' && edition.title
    ? edition.title
    : t('illustration.frameTitle')
  return h('div', { className: 'rk-view', 'data-readkit-illustration': '' },
    h('div', { className: 'rk-bar' },
      h(BackButton, {
        label: t('illustration.back'),
        title: t('illustration.back'),
        onClick: onBack,
        'data-readkit-illustration-back': '',
        'data-readkit-back': '',
      }),
      h('span', { className: 'rk-bar-title', title }, title),
      h('a', {
        'data-readkit-illustration-newtab': '',
        href: url || '#',
        target: '_blank',
        rel: 'noopener noreferrer',
        className: 'rk-btn rk-btn-outline',
      }, t('illustration.newtab')),
    ),
    h('iframe', {
      'data-readkit-illustration-frame': '',
      src: url,
      sandbox: '',
      title,
      referrerPolicy: 'no-referrer',
      className: 'rk-frame',
    }),
  )
}

const railItems = [
  ['original', 'mode.original'],
  ['parallel', 'mode.parallel'],
  ['zh', 'mode.zh'],
  ['mixed-zh-en', 'mode.mixedZhEn'],
  ['mixed-en-zh', 'mode.mixedEnZh'],
  ['annotate', 'mode.annotate'],
] as const satisfies readonly (readonly [string, LabelKey])[]
type ReadingMode = typeof railItems[number][0]
const READING_MODES: readonly string[] = railItems.map(([value]) => value)

function isReadingMode(value: string): value is ReadingMode {
  return READING_MODES.includes(value)
}

function ReadingModes({ t, safeMode, available, modeReasons, selectReadingMode, immersive }: {
  t: Translate, safeMode: ReadingMode, available: Record<ReadingMode, boolean>
  modeReasons: Record<ReadingMode, string>, selectReadingMode(mode: ReadingMode): void, immersive: boolean
}) {
  const modeRailRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const rail = modeRailRef.current
    if (safeMode === 'original') {
      if (rail) rail.scrollLeft = 0
      return
    }
    const selected = rail?.querySelector('[aria-pressed="true"]')
    if (!rail || !selected) return
    const bounds = rail.getBoundingClientRect()
    const item = selected.getBoundingClientRect()
    if (item.left < bounds.left) rail.scrollLeft += item.left - bounds.left - 6
    else if (item.right > bounds.right) rail.scrollLeft += item.right - bounds.right + 6
  }, [safeMode, immersive])

  return h('div', {
    ref: modeRailRef,
    className: 'rk-rail',
    'data-readkit-modes': '',
    role: 'group',
    'aria-label': t('mode.group'),
  }, [railItems.slice(0, 3), railItems.slice(3)].map((items, group) => h('div', {
    className: 'rk-mode-group', key: group, role: 'group',
    'aria-label': t(group ? 'mode.studyGroup' : 'mode.readGroup'),
  }, items.map(([value, labelKey]) => {
    const label = t(labelKey)
    const isAvailable = Boolean(available[value])
    const reason = modeReasons[value] || ''
    const attrs: React.ButtonHTMLAttributes<HTMLButtonElement> & {
      key: ReadingMode, [attribute: `data-readkit-${string}`]: string
    } = {
      key: value,
      type: 'button',
      className: 'rk-mode',
      'data-readkit-reading-mode': value,
      'aria-pressed': safeMode === value ? 'true' : 'false',
      disabled: !isAvailable,
      title: isAvailable ? label : (reason || label),
      'aria-label': label,
      onClick: () => selectReadingMode(value),
    }
    if (!isAvailable) attrs['aria-label'] = `${label} · ${reason || t('mode.whyError')}`
    if (value === 'original' || value === 'parallel' || value === 'zh') attrs['data-readkit-mode'] = value
    if (value === 'mixed-zh-en') attrs['data-readkit-study-direction'] = 'zh-en'
    if (value === 'mixed-en-zh') attrs['data-readkit-study-direction'] = 'en-zh'
    if (value === 'annotate') attrs['data-readkit-study-mode'] = 'annotate'
    return h('button', attrs, label)
  }))))
}
