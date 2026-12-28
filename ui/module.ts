// The only DSH capabilities consumed by the panel. No Node imports or extra loaders.
interface PanelContext {
  effect(run: () => unknown, label: string): void
  locale: {
    getLocale?(): { active?: unknown } | undefined
    register(namespace: string, labels: typeof dictionaries): unknown
    bind(namespace: string): (key: string) => unknown
  }
  sidebarRight: PanelSidebar
  sidebarRightTabs: {
    register(tab: {
      id: string, kind: string, title(): string
      guide: { id: string, order: number, title(): string, description(): string }[]
    }): unknown
  }
  slots: {
    inject(name: string, run: () => unknown): void
    register(slot: { name: 'sidebar.right.pane.tab', key: string, locale: string }
      | { name: 'conversation.composer.dock', id: string, order: number },
    render: React.ComponentType): unknown
  }
}

function panelModule() {
  const id = 'dsh-readkit'

  /** 把启动进度报给 Host，便于在没有浏览器控制时定位失败点。 */
  const report = (step: string, message?: unknown) => {
    const query = new URLSearchParams({
      step,
      ...(message === undefined ? {} : { msg: String(message).slice(0, 300) }),
    })
    try {
      fetch(`/readkit/api/report?${query}`).catch(() => {})
    } catch {
      // 报告本身不能影响插件
    }
  }

  return {
    inject: ['slots', 'sidebarRightTabs', 'sidebarRight', 'locale'],
    apply(ctx: PanelContext) {
      report('module')
      // 解释语言跟随当前 UI locale：每次请求时通过宿主 locale 服务读取，不缓存初始值。
      readActiveLocale = () => ctx?.locale?.getLocale?.()?.active

      let t = fallbackText
      try {
        ctx.effect(() => ctx.locale.register(NS, dictionaries), 'readkit: locale')
        const bound = ctx.locale.bind(NS)
        t = (key) => {
          const value = bound(key)
          return typeof value === 'string' && value !== key ? value : fallbackText(key)
        }
        report('locale')
      } catch (error) {
        console.error('[readkit] locale registration failed', error)
        report('locale-failed', error instanceof Error ? error.message : error)
      }

      try {
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id,
          kind: 'readkit-library',
          title: () => t('tab.title'),
          guide: [{
            id: 'open',
            order: 70,
            title: () => t('tab.title'),
            description: () => t('tab.description'),
          }],
        }), 'readkit: sidebar tab type')
        report('tabtype')
      } catch (error) {
        console.error('[readkit] tab type registration failed', error)
        report('tabtype-failed', error instanceof Error ? error.message : error)
      }

      try {
        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: id,
          locale: NS,
        }, function ReadkitLibrary() {
          return h(ReadkitPanel, { t, sidebarRight: ctx.sidebarRight })
        }))
        report('slot')
      } catch (error) {
        console.error('[readkit] tab body registration failed', error)
        report('slot-failed', error instanceof Error ? error.message : error)
      }

      // 输入框下方的入口：点一下直接打开右侧栏的读书库。
      try {
        const OpenLibrary = () => {
          const [hover, setHover] = useState(false)
          return h('button', {
            type: 'button',
            title: t('tab.description'),
            'aria-label': t('tab.title'),
            onClick: () => {
              try {
                ctx.sidebarRight.openTab('readkit-library')
              } catch (error) {
                console.error('[readkit] openTab failed', error)
                report('open-failed', error instanceof Error ? error.message : error)
              }
            },
            onMouseEnter: () => setHover(true),
            onMouseLeave: () => setHover(false),
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              height: 26,
              padding: '0 10px',
              margin: '0 6px 6px',
              border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
              borderRadius: 13,
              background: hover
                ? 'var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.05))'
                : 'transparent',
              color: 'var(--dsw-alias-label-secondary, #555)',
              font: 'inherit',
              fontSize: 12,
              cursor: 'pointer',
            },
          }, h(Icon, { name: 'book', size: 14 }), h('span', null, t('tab.title')))
        }
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: `${id}/open`,
          order: 40,
        }, OpenLibrary))
        report('dock')
      } catch (error) {
        console.error('[readkit] composer dock registration failed', error)
        report('dock-failed', error instanceof Error ? error.message : error)
      }
    },
  }
}
