// Render only for the active study mode, without a second session or request.
function renderStudy(t: Translate, study: ReturnType<typeof useChapterStudy>,
  selectReadingMode: (mode: ReadingMode) => void,
  triggerLookup: ReturnType<typeof useReaderLookup>['triggerLookup']) {
  const {
    studyLevel, setStudyLevel, studyRatio, setStudyRatio, studyModeName, studyDirection,
    studyConfigState, studyConfigError, studyGenerating, studyError, activeStudyResult,
    canGenerateStudy, generateStudy,
  } = study
  const resultStats = panelRecord(activeStudyResult?.stats)
    ? activeStudyResult.stats
    : null
  const resultMode = activeStudyResult?.mode === 'mixed'
    ? 'mixed'
    : activeStudyResult?.mode === 'annotate'
      ? 'annotate'
      : (studyModeName === 'mixed' ? 'mixed' : 'annotate')
  const resultDirection = activeStudyResult?.direction === 'en-zh'
    ? 'en-zh'
    : activeStudyResult?.direction === 'zh-en'
      ? 'zh-en'
      : studyDirection
  const fallbackBlocks = Number(resultStats?.fallbackBlocks)
  let statsText = ''
  if (activeStudyResult) {
    if (!resultStats) {
      statsText = t('study.stats.none')
    } else if (resultMode === 'mixed' && resultDirection === 'en-zh') {
      statsText = fill(t('study.stats.mixedEnZh'), {
        replacements: resultStats.replacements ?? 0,
        replacedWords: resultStats.replacedWords ?? 0,
        totalWords: resultStats.totalWords ?? 0,
        coverage: resultStats.coverage ?? 0,
      })
    } else if (resultMode === 'mixed') {
      statsText = fill(t('study.stats.mixed'), {
        replacements: resultStats.replacements ?? 0,
        replacedZhChars: resultStats.replacedZhChars ?? 0,
        totalZhChars: resultStats.totalZhChars ?? 0,
        coverage: resultStats.coverage ?? 0,
      })
    } else {
      statsText = fill(t('study.stats.annotate'), {
        replacements: resultStats.replacements ?? 0,
        words: resultStats.words ?? 0,
        coverage: resultStats.coverage ?? 0,
      })
    }
    if (fallbackBlocks > 0) {
      statsText += ` · ${fill(t('study.stats.fallback'), { fallbackBlocks })}`
    }
  }
  const studyErrorText = studyConfigState === 'error' ? studyConfigError : (studyError || '')
  let generateTitle = t('study.generate')
  if (studyGenerating) generateTitle = t('study.generating')
  else if (studyConfigState === 'loading') generateTitle = t('study.configLoading')
  else if (studyConfigState === 'error') generateTitle = studyConfigError || t('study.configError')
  else if (studyConfigState === 'unavailable') generateTitle = t('study.unavailable')
  const generateDisabled = !canGenerateStudy
  return h('div', { className: 'rk-study', 'data-readkit-study': '' },
    h('div', { className: 'rk-study-head' },
      h('span', { className: 'rk-study-title' }, t('study.title')),
      activeStudyResult && activeStudyResult.title
        ? h('span', { className: 'rk-study-title' }, String(activeStudyResult.title))
        : null,
      h('button', {
        type: 'button',
        className: 'rk-btn',
        'data-readkit-study-close': '',
        onClick: () => selectReadingMode('original'),
      }, t('study.close')),
    ),
    h('div', { className: 'rk-study-tools' },
      h('label', { className: 'rk-field' },
        h('span', { className: 'rk-field-label' }, t('study.level')),
        h('select', {
          className: 'rk-select',
          'data-readkit-study-level': '',
          'aria-label': t('study.level'),
          value: studyLevel,
          onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
            if (isStudyLevel(event.target.value)) setStudyLevel(event.target.value)
          },
        }, STUDY_LEVELS.map(level => h('option', { key: level, value: level },
          t(`study.level.${level}`))))),
      h('label', { className: 'rk-field' },
        h('span', { className: 'rk-field-label' }, t('study.ratio')),
        h('input', {
          type: 'range',
          className: 'rk-range',
          'data-readkit-study-ratio': '',
          min: 5,
          max: 30,
          step: 1,
          value: studyRatio,
          disabled: studyModeName !== 'mixed',
          'aria-label': t('study.ratio'),
          title: t('study.ratioHint'),
          onChange: (event: React.ChangeEvent<HTMLInputElement>) => setStudyRatio(event.target.value),
        }),
        h('span', { className: 'rk-field-label' }, `${studyRatio}%`)),
      h('button', {
        type: 'button',
        className: 'rk-btn rk-btn-accent rk-btn-outline',
        'data-readkit-study-generate': '',
        disabled: generateDisabled,
        'aria-busy': studyGenerating ? true : undefined,
        title: generateDisabled ? generateTitle : t('study.generate'),
        onClick: generateStudy,
      }, studyGenerating ? t('study.generating') : t('study.generate')),
    ),
    studyConfigState === 'loading'
      ? h('div', { 'data-readkit-study-progress': '', className: 'rk-study-meta', role: 'status' },
          t('study.configLoading'))
      : null,
    studyConfigState === 'unavailable'
      ? h('div', { 'data-readkit-study-unavailable': '', className: 'rk-study-hint rk-paper-note-warn', role: 'status' },
          t('study.unavailable'))
      : null,
    studyGenerating
      ? h('div', { 'data-readkit-study-progress': '', className: 'rk-study-meta', role: 'status' },
          t('study.generating'))
      : null,
    studyErrorText
      ? h('div', { 'data-readkit-study-error': '', className: 'rk-paper-note rk-paper-note-warn', role: 'alert' },
          studyErrorText)
      : null,
    activeStudyResult && fallbackBlocks > 0
      ? h('div', { 'data-readkit-study-warning': '', className: 'rk-study-hint', role: 'status' },
          fill(t('study.warningFallback'), { count: fallbackBlocks }))
      : null,
    activeStudyResult
      ? h('div', { 'data-readkit-study-stats': '', className: 'rk-study-meta' }, statsText)
      : null,
    !activeStudyResult && !studyGenerating
      ? h('div', { 'data-readkit-study-empty': '', className: 'rk-study-hint' }, t('study.empty'))
      : null,
    activeStudyResult
      ? h('div', { 'data-readkit-study-body': '', className: 'rk-study-body rk-prose' },
          activeStudyResult.blocks.map((block, blockIndex) => {
            const tokens = parseMarkedText(block)
            const plainBlock = plainTextOfTokens(tokens)
            return h('p', { key: blockIndex },
              tokens.map((token, tokenIndex) => (
                token.type === 'mark'
                  ? h('button', {
                      key: tokenIndex,
                      type: 'button',
                      className: 'rk-mark',
                      'data-readkit-study-mark': '',
                      'data-word': token.visible,
                      'data-hint': token.hint,
                      title: token.hint,
                      'aria-label': `${token.visible} — ${token.hint}`,
                      onClick: () => {
                        const reverse = resultMode === 'mixed' && resultDirection === 'en-zh'
                        triggerLookup(reverse ? token.hint : token.visible, {
                          force: true, gloss: reverse ? token.visible : token.hint, sentence: plainBlock,
                        })
                      },
                    }, token.visible)
                  : h('span', { key: tokenIndex }, token.text)
              )))
          }))
      : null,
  )
}
