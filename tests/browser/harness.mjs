import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = await import(process.env.READKIT_PLAYWRIGHT_URL || 'playwright')
const files = {}
for (const pkg of ['react', 'react-dom']) {
  const dir = process.env.READKIT_REACT_DIR || path.join(path.dirname(require.resolve(pkg + '/package.json')), 'umd')
  files[pkg] = await readFile(path.join(dir, pkg + '.development.js'), 'utf8')
}

export const html = `<!doctype html><meta charset="utf-8"><style>html,body,#app{height:100%;margin:0}*{box-sizing:border-box}</style>
<div id="app"></div><script src="/react"></script><script src="/react-dom"></script>
<script>
window.__ModuleLoader__ = {load(plugin) {
  let labels
  plugin.factory(() => React).apply({
    effect(fn) { fn() },
    sidebarRight: { enterFullscreen() {}, exitFullscreen() {} },
    sidebarRightTabs: { register() {} },
    locale: {
      register(ns, dict) { labels = dict },
      bind() { return k => labels[location.search === '?en' ? 'en' : 'zh'][k] }
    },
    slots: {
      inject(name, fn) { if (name === 'sidebar.right.pane.tab') fn() },
      register(slot, Panel) {
        ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(Panel))
      }
    }
  })
}}
</script><script src="/client"></script>`

export { chromium, files }
