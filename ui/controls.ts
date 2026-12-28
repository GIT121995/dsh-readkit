declare const useLayoutEffect: typeof React.useLayoutEffect

// ------------------------------------------------------------ 小组件
type BackProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string, [key: `data-readkit-${string}`]: string
}
function BackButton({ label, title, onClick, ...rest }: BackProps) {
  return h('button', {
    type: 'button',
    className: 'rk-btn rk-back',
    onClick,
    title: title || label,
    'aria-label': title || label,
    ...rest,
  },
    h(Icon, { name: 'chevronLeft' }),
    h('span', { className: 'rk-btn-label' }, label))
}

// 阅读外观：四套背景 + 字号/段落间距。弹层挂在顶栏上，避免混入阅读模式。
function AppearanceMenu({
  t, theme, fontSize, paragraphGap, onSelectTheme, onFontSize, onParagraphGap,
}: {
  t: Translate, theme: Theme, fontSize: number, paragraphGap: number
  onSelectTheme(value: Theme): void, onFontSize(step: number): void, onParagraphGap(step: number): void
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const focusTrigger = () => {
    nextFrame(() => {
      try { triggerRef.current?.focus?.() } catch { /* ignore */ }
    })
  }

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && event.target instanceof Node && !wrapRef.current.contains(event.target)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      focusTrigger()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    nextFrame(() => {
      const pop = popRef.current
      if (!pop) return
      const active = pop.querySelector<HTMLElement>('[aria-checked="true"]') || pop.querySelector<HTMLElement>('button')
      try { active?.focus?.() } catch { /* ignore */ }
    })
  }, [open])

  const themeChoices = THEME_VALUES.map(value => h('button', {
    key: value,
    type: 'button',
    role: 'radio',
    'aria-checked': theme === value ? 'true' : 'false',
    className: 'rk-theme-option',
    'data-readkit-theme-option': value,
    title: t(`appearance.${value}`),
    onClick: () => {
      if (typeof onSelectTheme === 'function') onSelectTheme(value)
      setOpen(false)
      focusTrigger()
    },
  }, h('span', { className: `rk-theme-dot rk-theme-dot-${value}` }),
    h('span', { className: 'rk-theme-name' }, t(`appearance.${value}`))))

  const fontRow = h('div', { className: 'rk-theme-section' },
    h('div', { className: 'rk-theme-title' }, t('appearance.fontSize')),
    h('div', { className: 'rk-step-row' },
      h('button', {
        type: 'button',
        className: 'rk-step-btn',
        'data-readkit-font-size': 'smaller',
        disabled: fontSize <= 0,
        title: `${t('appearance.fontSize')} · ${t('appearance.smaller')}`,
        'aria-label': `${t('appearance.fontSize')} · ${t('appearance.smaller')}`,
        onClick: () => {
          if (fontSize > 0 && typeof onFontSize === 'function') onFontSize(fontSize - 1)
        },
      }, h(Icon, { name: 'minus', size: 12 })),
      h('span', {
        className: 'rk-step-value',
        'data-readkit-font-size-value': '',
        'aria-live': 'polite',
      }, t(FONT_LABEL_KEYS[fontSize] || FONT_LABEL_KEYS[STANDARD_STEP])),
      h('button', {
        type: 'button',
        className: 'rk-step-btn',
        'data-readkit-font-size': 'larger',
        disabled: fontSize >= FONT_SCALE_STEPS.length - 1,
        title: `${t('appearance.fontSize')} · ${t('appearance.larger')}`,
        'aria-label': `${t('appearance.fontSize')} · ${t('appearance.larger')}`,
        onClick: () => {
          if (fontSize < FONT_SCALE_STEPS.length - 1 && typeof onFontSize === 'function') onFontSize(fontSize + 1)
        },
      }, h(Icon, { name: 'plus', size: 12 }))))

  const gapRow = h('div', { className: 'rk-theme-section' },
    h('div', { className: 'rk-theme-title' }, t('appearance.paragraphSpacing')),
    h('div', { className: 'rk-step-row' },
      h('button', {
        type: 'button',
        className: 'rk-step-btn',
        'data-readkit-paragraph-spacing': 'smaller',
        disabled: paragraphGap <= 0,
        title: `${t('appearance.paragraphSpacing')} · ${t('appearance.smaller')}`,
        'aria-label': `${t('appearance.paragraphSpacing')} · ${t('appearance.smaller')}`,
        onClick: () => {
          if (paragraphGap > 0 && typeof onParagraphGap === 'function') onParagraphGap(paragraphGap - 1)
        },
      }, h(Icon, { name: 'minus', size: 12 })),
      h('span', {
        className: 'rk-step-value',
        'data-readkit-paragraph-spacing-value': '',
        'aria-live': 'polite',
      }, t(GAP_LABEL_KEYS[paragraphGap] || GAP_LABEL_KEYS[STANDARD_STEP])),
      h('button', {
        type: 'button',
        className: 'rk-step-btn',
        'data-readkit-paragraph-spacing': 'larger',
        disabled: paragraphGap >= PARAGRAPH_GAP_STEPS.length - 1,
        title: `${t('appearance.paragraphSpacing')} · ${t('appearance.larger')}`,
        'aria-label': `${t('appearance.paragraphSpacing')} · ${t('appearance.larger')}`,
        onClick: () => {
          if (paragraphGap < PARAGRAPH_GAP_STEPS.length - 1 && typeof onParagraphGap === 'function') {
            onParagraphGap(paragraphGap + 1)
          }
        },
      }, h(Icon, { name: 'plus', size: 12 }))))

  return h('div', { className: 'rk-theme-wrap', ref: wrapRef },
    h('button', {
      type: 'button',
      ref: triggerRef,
      className: 'rk-btn rk-iconbtn',
      'data-readkit-appearance-menu': '',
      'data-readkit-theme-menu': '',
      'aria-haspopup': 'dialog',
      'aria-expanded': open ? 'true' : 'false',
      'aria-label': `${t('appearance.title')} · ${t('appearance.hint')}`,
      title: `${t('appearance.title')} · ${t('appearance.hint')}`,
      onClick: () => setOpen(value => !value),
    }, h(Icon, { name: 'type' }),
      h('span', { className: 'rk-btn-label rk-theme-label' }, t('appearance.button'))),
    open
      ? h('div', {
          className: 'rk-theme-pop',
          role: 'dialog',
          'aria-label': t('appearance.title'),
          ref: popRef,
          'data-readkit-appearance-popover': '',
          'data-readkit-theme-popover': '',
        },
        h('div', { className: 'rk-theme-section' },
          h('div', { className: 'rk-theme-title' }, t('appearance.background')),
          h('div', {
            className: 'rk-theme-options',
            role: 'radiogroup',
            'aria-label': t('appearance.background'),
          }, themeChoices)),
        fontRow,
        gapRow)
      : null)
}

type StudioKind = 'translate' | 'illustrate'
type JobInfo = {
  status: 'starting' | 'pending' | 'queued' | 'running' | 'done' | 'cancelled' | 'error'
  jobId?: string, stage?: string, done?: number, total?: number, error?: string | null, message?: string
}
function JobStrip({ t, type, job, onCancel, onDismiss, onRetry }: {
  t: Translate, type: StudioKind, job: JobInfo | null
  onCancel(type: StudioKind): void, onDismiss(type: StudioKind): void, onRetry(type: StudioKind): void
}) {
  if (!job) return null
  const running = job.status === 'running' || job.status === 'starting'
  const failed = job.status === 'error'
  const done = job.status === 'done'
  const cancelled = job.status === 'cancelled'
  const stage = job.stage || (done ? 'done' : failed ? 'error' : cancelled ? 'cancelled' : 'queued')
  let statusText = ''
  if (done) statusText = t(type === 'translate' ? 'job.translateDone' : 'job.illustrateDone')
  else if (failed) statusText = t('job.failed')
  else if (cancelled) statusText = t('job.cancelled')
  else {
    const stageKey = `job.stage.${stage}`
    const stageLabel = isLabelKey(stageKey) ? t(stageKey) : stageKey
    const total = Number(job.total) || 0
    const doneCount = Number(job.done) || 0
    statusText = (stageLabel === stageKey ? t('job.stage.queued') : stageLabel)
      + (total > 0 ? ` · ${doneCount}/${total}` : '')
  }
  const total = Number(job.total) || 0
  const doneCount = Number(job.done) || 0
  const percent = total > 0 ? Math.max(0, Math.min(100, Math.round((doneCount / total) * 100))) : 0
  const titleKey = type === 'translate' ? 'job.translateTitle' : 'job.illustrateTitle'
  const errorText = job.error ? String(job.error) : (failed ? t('job.failed') : '')
  return h('div', {
    className: `rk-job${done ? ' rk-job-done' : ''}${failed ? ' rk-job-failed' : ''}`,
    'data-readkit-job': type,
    'aria-busy': running ? 'true' : undefined,
  },
    h('div', { className: 'rk-job-head' },
      h('span', { className: 'rk-job-title' }, t(titleKey)),
      h('span', { className: 'rk-job-status', 'data-readkit-job-status': '', role: 'status' }, statusText),
      h('span', { className: 'rk-job-actions' },
        failed
          ? h('button', {
              type: 'button',
              className: 'rk-btn rk-btn-accent',
              'data-readkit-job-retry': '',
              onClick: () => onRetry && onRetry(type),
            }, t('job.retry'))
          : null,
        h('button', {
          type: 'button',
          className: 'rk-btn rk-btn-outline',
          'data-readkit-job-cancel': '',
          disabled: !running || !job.jobId,
          title: t('job.cancel'),
          onClick: () => onCancel && onCancel(type),
        }, t('job.cancel')),
        h('button', {
          type: 'button',
          className: 'rk-btn',
          'data-readkit-job-dismiss': '',
          disabled: running,
          title: t('job.dismiss'),
          onClick: () => onDismiss && onDismiss(type),
        }, t('job.dismiss')),
      ),
    ),
    h('div', {
      className: 'rk-job-bar',
      'data-readkit-job-progress': '',
      role: 'progressbar',
      'aria-valuemin': 0,
      'aria-valuemax': total,
      'aria-valuenow': Math.min(doneCount, total > 0 ? total : doneCount),
    }, h('div', { className: 'rk-job-fill', style: { width: `${percent}%` } })),
    errorText ? h('div', { className: 'rk-job-error', 'data-readkit-job-error': '', role: 'alert' }, errorText) : null,
  )
}
