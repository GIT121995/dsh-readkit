function useReaderKeys(no: number, retellOpen: boolean, closeRetell: () => void,
  askOpen: boolean, closeAsk: () => void, lookup: Lookup | null, closeLookup: () => void,
  immersive: boolean, onExitImmersive: ReaderProps['onExitImmersive'],
  prevChapter: { no: number } | null, nextChapter: { no: number } | null,
  onSwitchChapter: ReaderProps['onSwitchChapter']) {
  // 键盘：Esc 先关弹窗/查词，再退出沉浸；←/→ 翻章（输入或弹窗聚焦时不触发）。
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      const modal = retellOpen ? closeRetell : askOpen ? closeAsk : lookup ? closeLookup : null
      const themeOpen = !modal && document.querySelector('[data-readkit-theme-popover]')
      if (event.key === 'Escape') {
        const dismiss = modal ?? (!themeOpen && immersive ? onExitImmersive : null)
        if (!dismiss) return
        event.preventDefault()
        event.stopPropagation()
        dismiss()
        return
      }
      if (modal || themeOpen) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      const target = event.target instanceof HTMLElement ? event.target : null
      const tag = target && typeof target.tagName === 'string' ? target.tagName.toLowerCase() : ''
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (target && target.isContentEditable)) return
      if (typeof document !== 'undefined' && document.querySelector('[data-readkit-ask-popup]')) return
      const chapter = event.key === 'ArrowLeft' ? prevChapter : nextChapter
      if (!chapter) return
      event.preventDefault()
      event.stopPropagation()
      onSwitchChapter(chapter.no)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [retellOpen, askOpen, lookup, immersive, prevChapter, nextChapter, no])
}
