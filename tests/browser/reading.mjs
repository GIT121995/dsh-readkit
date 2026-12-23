import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = await import(process.env.READKIT_PLAYWRIGHT_URL || 'playwright')
const files = { client: await readFile('client.js', 'utf8') }
for (const pkg of ['react', 'react-dom']) {
  const dir = process.env.READKIT_REACT_DIR || path.join(path.dirname(require.resolve(pkg + '/package.json')), 'umd')
  files[pkg] = await readFile(path.join(dir, pkg + '.development.js'), 'utf8')
}

const html = `<!doctype html><meta charset="utf-8"><style>html,body,#app{height:100%;margin:0}*{box-sizing:border-box}</style>
<div id="app"></div><script src="/react"></script><script src="/react-dom"></script>
<script>
window.__ModuleLoader__ = {load(plugin) {
  let labels
  plugin.factory(() => React).apply({
    effect(fn) { fn() },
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

const blocks = Array.from({ length: 120 }, (_, i) => 'Paragraph ' + i + '. A quiet valley and a long road. '.repeat(6))
const toc = [1, 2].map(no => ({ no, title: 'Chapter ' + no, done: no === 1 }))
const books = ['alpha', 'beta'].map(id => ({ id, title: 'Book ' + id, chapters: 2, done: 1, toc }))
const browser = await chromium.launch({ headless: true })
try {
  for (const lang of ['zh', 'en']) {
    const page = await browser.newPage({ viewport: { width: 380, height: 740 } })
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      const action = url.pathname.split('/').pop()
      if (!action) return route.fulfill({ contentType: 'text/html', body: html })
      if (Object.hasOwn(files, action)) return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: files[action] })
      const book = books.find(b => b.id === url.searchParams.get('id'))
      const no = Number(url.searchParams.get('no'))
      const responses = {
        books: { books }, book, bookmarks: { bookmarks: [] }, illustrated: { editions: [] },
        chapter: { no, title: 'Section ' + no, text: blocks.join('\n\n'), blocks, language: 'en',
          translation: no === 2 ? { aligned: true, blocks: blocks.map((_, i) => '译文' + i) } : null },
        remove: { ok: true },
      }
      return route.fulfill({ json: responses[action] ?? {} })
    })
    await page.goto('http://readkit.test/?' + lang)
    const locate = key => page.locator('[data-readkit-' + key + ']')
    const click = key => locate(key).first().click()
    const back = () => click('back')
    const original = locate('original-text')
    const scroll = locate('scroll')
    const mark = locate('mark-read')
    const resume = locate('resume')
    await locate('open-book').first().waitFor()
    assert.equal(await resume.count(), 0)
    await click('open-book="alpha"')
    await click('open-chapter="2"')
    await original.waitFor()
    await original.locator('p').nth(47).evaluate(p => {
      p.scrollIntoView()
      document.querySelector('[data-readkit-scroll]').scrollTop -= 3
    })
    await page.waitForFunction(() => document.querySelector('[data-readkit-scroll]').scrollTop > 100)
    await page.waitForFunction(() => Object.keys(localStorage).some(k =>
      k.startsWith('readkit.reading.') && JSON.parse(localStorage[k]).positions[2]?.block === 47))
    await back()
    await locate('bookview').waitFor()
    await page.setViewportSize({ width: 560, height: 740 })
    await page.reload()
    assert.ok((await resume.innerText()).includes(lang === 'zh' ? '继续阅读' : 'Continue reading'))
    await resume.click()
    await original.waitFor()
    const offset = await original.locator('p').nth(47).evaluate(p =>
      p.getBoundingClientRect().top - document.querySelector('[data-readkit-scroll]').getBoundingClientRect().top)
    assert.ok(Math.abs(offset - 3) < 8, 'anchor shifted by ' + (offset - 3))
    await mark.click()
    assert.equal(await mark.getAttribute('aria-pressed'), 'true')
    assert.equal(await mark.innerText(), lang === 'zh' ? '已读完，点击撤销' : 'Read · Undo')
    await click('reading-mode="parallel"')
    await back()
    await locate('bookview').waitFor()
    await back()
    const alpha = locate('open-book="alpha"')
    await page.setViewportSize({ width: 380, height: 740 })
    await resume.waitFor()
    assert.ok(await resume.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth))
    if (process.env.READKIT_PREVIEW_DIR) {
      await page.screenshot({ path: path.join(process.env.READKIT_PREVIEW_DIR, 'reading-shelf-' + lang + '.png') })
    }
    assert.match(await alpha.locator('[data-readkit-read-count]').innerText(), /1\/2/)
    const notes = await alpha.locator('[data-readkit-note-count]').innerText()
    await page.reload()
    await resume.click()
    await locate('parallel').waitFor()
    await mark.click()
    assert.equal(await mark.getAttribute('aria-pressed'), 'false')
    await back()
    await back()
    assert.match(await alpha.locator('[data-readkit-read-count]').innerText(), /0\/2/)
    assert.equal(await alpha.locator('[data-readkit-note-count]').innerText(), notes)
    await click('open-book="beta"')
    await click('open-chapter="2"')
    await original.waitFor()
    await back()
    await back()
    await locate('resume="beta"').waitFor()
    page.once('dialog', dialog => dialog.accept())
    await click('remove-book="beta"')
    await locate('resume="alpha"').waitFor()
    await page.reload()
    await locate('resume="alpha"').waitFor()
    await resume.click()
    await locate('parallel').waitFor()
    await click('end-prev')
    await original.waitFor()
    assert.equal(await scroll.evaluate(el => el.scrollTop), 0)
    await back()
    await back()
    await locate('resume="alpha"').waitFor()
    await page.evaluate(() => {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('readkit.reading.')) localStorage.setItem(key, '{')
      }
    })
    await page.reload()
    await locate('open-book').first().waitFor()
    assert.equal(await resume.count(), 0)
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new Error('disabled') } })
    })
    await page.reload()
    await click('open-book="alpha"')
    await click('open-chapter="1"')
    await original.waitFor()
    await mark.click()
    await back()
    await back()
    await locate('resume="alpha"').waitFor()
    assert.match(await alpha.locator('[data-readkit-read-count]').innerText(), /1\/2/)
    assert.deepEqual(errors, [])
    console.log(lang, 'resume, reflow, navigation, progress, preferences and deletion passed')
    await page.close()
  }
} finally {
  await browser.close()
}
