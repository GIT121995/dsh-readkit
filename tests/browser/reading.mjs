import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, html, files } from './harness.mjs'

files.client = await readFile('client.js', 'utf8')
const measure = process.argv.includes('--perf')
const blocks = Array.from({ length: measure ? 270 : 120 }, (_, i) => 'Paragraph ' + i + '. A quiet valley and a long road. '.repeat(6))
const toc = [1, 2].map(no => ({ no, title: 'Chapter ' + no, done: no === 1 }))
const books = ['alpha', 'beta'].map(id => ({ id, title: 'Book ' + id, chapters: 2, done: 1, toc }))
const browser = await chromium.launch({ headless: true })
try {
  for (const lang of ['zh', 'en']) {
    const page = await browser.newPage({ viewport: { width: 380, height: 740 } })
    page.setDefaultTimeout(6000)
    const errors = []
    const versions = []
    const disk = new Map()
    const upload = Promise.withResolvers()
    const imported = { id: 'scan', title: 'Scan', chapters: 3, done: 0 }
    let pending
    let added = false
    let durable = false
    let failSave = false
    let markdown = ''
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      const action = url.pathname.split('/').pop()
      if (!action) return route.fulfill({ contentType: 'text/html', body: html })
      if (Object.hasOwn(files, action)) return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: files[action] })
      const book = books.find(b => b.id === url.searchParams.get('id'))
      const no = Number(url.searchParams.get('no'))
      if (action === 'scans') return route.fulfill({ json: { jobs: pending ? [pending, { ...pending, id: 'invalid', name: {} }] : [] } })
      if (action === 'import' && url.searchParams.has('scan')) {
        assert.equal(url.searchParams.get('scan'), pending.id)
        pending = url.searchParams.get('action') === 'retry' ? { ...pending, state: 'ready' } : null
        return route.fulfill({ json: { ok: true, job: pending } })
      }
      if (action === 'import') return upload.promise.then(() => {
        added = true
        return route.fulfill({ json: { ok: true, book: imported } })
      })
      if (action === 'retell') {
        const data = route.request().postDataJSON()
        if (data.action === 'save') versions.push({ text: data.text, saved: Date.now() })
        if (data.action === 'check') return route.fulfill({ json: { ok: true, partial: true, feedback: [{
          paragraph: 1, quote: 'A quiet valley', comment: lang === 'zh' ? '这条路经过哪里？' : 'Where does the road pass?',
        }] } })
        return route.fulfill({ json: { ok: true, versions } })
      }
      if (action === 'reading') {
        const { id, base, state } = route.request().postDataJSON()
        if (failSave) return route.fulfill({ status: 500, json: { ok: false } })
        if (base !== (disk.get(id)?.updated || 0)) return route.fulfill({ status: 409, json: { ok: false } })
        disk.set(id, state)
        return route.fulfill({ json: { ok: true, updated: state.updated } })
      }
      const rows = durable ? books.map(b => ({ ...b, readingKey: b.id, reading: disk.get(b.id) || null })) : books
      const responses = {
        books: { books: added ? [...rows, imported] : rows }, book, bookmarks: { bookmarks: [{ ...toc[1], offset: 12 }] }, illustrated: { editions: [] },
        chapter: { no, title: 'Section ' + no, text: blocks.join('\n\n'), blocks, language: 'en',
          translation: no === 2 ? { aligned: true, title: lang === 'zh' ? '山谷' : '',
            blocks: blocks.map((_, i) => '译文' + i) } : null },
        search: { total: 1, results: [{ ...toc[1], offset: 15, length: 5, match: 'quiet' }] },
        learning: { llm: { available: true } },
        remove: { ok: true },
      }
      if (markdown) {
        Object.assign(responses.chapter, { text: markdown, title: '第 1 部分' })
        responses.search.results[0].offset = markdown.indexOf('quiet')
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
    if (!measure && !process.argv.includes('--probe')) {
      await page.locator('input[type=file]').setInputFiles({
        name: 'Scan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('delayed fixture'),
      })
      const busy = page.locator('button[aria-busy=true]')
      await busy.waitFor()
      await click('open-book="beta"')
      await locate('bookview').waitFor()
      await back()
      await locate('open-book').first().waitFor()
      assert.equal(await busy.count(), 1, 'returning to the shelf lost the pending import')
      upload.resolve()
      await locate('open-book="scan"').waitFor()
      assert.equal(await busy.count(), 0)
      pending = { id: 'job-123456', name: '笔记.pdf', total: 0, done: 0,
        state: lang === 'zh' ? 'failed' : 'interrupted' }
      await page.reload()
      await locate('scan-open').waitFor()
      assert.equal(await locate('scan-open').count(), 1)
      await click('scan-open')
      await locate('scan-reader').waitFor()
      assert.match(await locate('scan-retry').innerText(), lang === 'zh' ? /继续导入/ : /Resume|Retry|Continue/)
      page.once('dialog', dialog => dialog.dismiss())
      await click('scan-clear')
      await click('scan-retry')
      await locate('scan-state="ready"').waitFor()
      await click('scan-clear')
      await locate('scan-open').waitFor({ state: 'detached' })
      assert.equal(pending, null)
    }
    await click('open-book="alpha"')
    if (process.argv.includes('--probe')) {
      await click('open-chapter="2"')
      await original.waitFor()
      const reads = await scroll.evaluate(async el => {
        let count = 0
        const bounds = el.getBoundingClientRect
        el.getBoundingClientRect = function () { count++; return bounds.call(this) }
        el.scrollTop = 900
        for (let i = 0; i < 100; i++) el.dispatchEvent(new Event('scroll'))
        window.dispatchEvent(new Event('pagehide'))
        const saved = Object.keys(localStorage).filter(k => k.startsWith('readkit.reading.'))
          .map(k => JSON.parse(localStorage[k])).find(s => s.last === 2)
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        el.getBoundingClientRect = bounds
        return { count, ratio: saved?.positions?.[2]?.ratio }
      })
      assert.ok(reads.ratio > 0)
      await back()
      await page.evaluate(() => {
        const get = window.fetch
        window.fetch = (url, options) => {
          if (String(url).includes('/search?')) {
            window.startedSearch = true
            return new Promise(resolve => {
              options?.signal?.addEventListener('abort', () => {
                window.stoppedSearch = true
                resolve(Response.json({ total: 1, results: [{ no: 1, title: 'stale-query-hit' }] }))
              })
            })
          }
          if (!String(url).includes('/chapter?')) return get(url, options)
          window.started = true
          return new Promise((resolve, reject) => {
            options?.signal?.addEventListener('abort', () => {
              window.stopped = true
              reject(new DOMException('Stopped', 'AbortError'))
            })
          })
        }
      })
      await click('open-chapter="1"')
      await page.waitForFunction(() => window.started)
      await back()
      await locate('bookview').waitFor()
      await page.waitForFunction(() => window.stopped)
      const aborted = await page.evaluate(() => !!window.stopped)
      console.log(lang, '100 scroll events', reads, 'request aborted', aborted)
      assert.ok(reads.count <= 2 && aborted)
      await locate('search').fill('delayed query')
      await page.waitForFunction(() => window.startedSearch)
      await click('search-clear')
      await page.waitForFunction(() => window.stoppedSearch)
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      assert.equal(await locate('search').inputValue(), '')
      assert.ok(!(await page.locator('body').innerText()).includes('stale-query-hit'))
      assert.deepEqual(errors, [])
      await page.close()
      continue
    }
    if (measure) {
      const times = []
      for (let i = 0; i <= 20; i++) {
        await locate('open-chapter="2"').waitFor()
        const elapsed = await page.evaluate(async () => {
          const start = performance.now()
          document.querySelector('[data-readkit-open-chapter="2"]').click()
          while (!document.querySelector('[data-readkit-original-text] p')) {
            if (performance.now() - start > 5000) throw Error('Chapter render timed out')
            await new Promise(requestAnimationFrame)
          }
          // Include layout. Does not measure display compositing or a real DSH backend.
          if (!document.querySelector('[data-readkit-scroll]').scrollHeight) throw Error('Empty chapter')
          return performance.now() - start
        })
        if (i) times.push(elapsed)
        await back()
      }
      times.sort((a, b) => a - b)
      console.log(lang, 'chapter layout (ms)', { samples: times.length,
        median: Math.round((times[9] + times[10]) / 2), p95: Math.round(times[18]), max: Math.round(times[19]) })
      assert.deepEqual(errors, [])
      await page.close()
      continue
    }
    // A jump starts in the original even with a saved study preference.
    // It must not override subsequent manual mode changes.
    for (const entry of ['bookmark', 'result']) {
      if (entry === 'result') {
        await locate('search').fill('quiet')
        await click('search-submit')
      }
      await click(entry)
      await original.waitFor()
      for (const mode of ['mixed-zh-en', 'parallel', 'zh', 'mixed-en-zh', 'annotate']) {
        const button = locate(`reading-mode="${mode}"`)
        await button.click()
        assert.equal(await button.getAttribute('aria-pressed'), 'true', entry + ' ' + mode)
        if (mode.startsWith('mixed')) await locate('study-generate').waitFor()
      }
      if (entry === 'result') await click('reading-mode="original"')
      await back()
    }
    await click('open-chapter="2"')
    await original.waitFor()
    await page.setViewportSize({ width: 360, height: 740 })
    await click('retell')
    const sheet = locate('retell-sheet')
    const input = sheet.locator('textarea')
    await input.fill('A long road.')
    await click('retell-save')
    await sheet.locator('summary').first().waitFor()
    await click('retell-check')
    await sheet.locator('blockquote').waitFor()
    assert.match(await sheet.innerText(), /仅核对|Only the beginning/)
    await sheet.locator('summary').first().click()
    assert.ok((await sheet.innerText()).includes(blocks[0]))
    assert.ok(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.READKIT_PREVIEW_DIR) {
      await page.screenshot({ path: path.join(process.env.READKIT_PREVIEW_DIR, 'retell-' + lang + '.png') })
    }
    await input.fill('An old road leads through a valley.')
    assert.match(await sheet.innerText(), /修改前|earlier draft/)
    await page.keyboard.press('Escape')
    await click('retell')
    await page.waitForFunction(() => !document.querySelector('[data-readkit-retell-sheet] textarea').readOnly)
    assert.equal(await input.inputValue(), 'An old road leads through a valley.')
    await click('retell-save')
    await sheet.locator('summary').nth(1).waitFor()
    await click('retell-close')
    const align = async i => original.locator('p').nth(i).evaluate(p => {
      p.scrollIntoView()
      document.querySelector('[data-readkit-scroll]').scrollTop += p.getBoundingClientRect().height * .35
    })
    const checkAnchor = async i => {
      await page.waitForTimeout(150)
      const fraction = await original.locator('p').nth(i).evaluate(p => {
        const rect = p.getBoundingClientRect()
        return (document.querySelector('[data-readkit-scroll]').getBoundingClientRect().top - rect.top) / rect.height
      })
      assert.ok(Math.abs(fraction - .35) < .04, 'paragraph ' + i + ' moved to fraction ' + fraction)
    }
    await align(31)
    const savedProgress = () => page.evaluate(() => Object.keys(localStorage)
      .filter(k => k.startsWith('readkit.reading.')).map(k => JSON.parse(localStorage[k]))
      .find(s => s.last === 2))
    await page.waitForFunction(() => Object.keys(localStorage).some(k =>
      k.startsWith('readkit.reading.') && JSON.parse(localStorage[k]).positions[2]?.block === 31))
    const settled = await savedProgress()
    await click('immersive')
    await page.setViewportSize({ width: 1152, height: 800 })
    await checkAnchor(31)
    await page.waitForTimeout(400) // Allow a redundant debounced save to surface.
    assert.deepEqual(await savedProgress(), settled, 'immersive reflow rewrote settled progress')
    await click('retell')
    await sheet.locator('summary').nth(1).waitFor()
    assert.equal(await input.inputValue(), versions[1].text)
    await page.keyboard.press('Escape')
    await page.locator('[data-readkit-immersive-state="on"]').waitFor()
    await align(68)
    await click('immersive')
    await page.setViewportSize({ width: 380, height: 740 })
    await checkAnchor(68)
    await click('immersive')
    await page.setViewportSize({ width: 960, height: 780 })
    await checkAnchor(68)
    await align(50)
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 380, height: 740 })
    await checkAnchor(50)
    const modes = locate('modes')
    assert.equal(await modes.locator('button').count(), 6)
    assert.ok(await modes.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.READKIT_PREVIEW_DIR) {
      await page.screenshot({ path: path.join(process.env.READKIT_PREVIEW_DIR, 'reading-toolbar-' + lang + '.png') })
    }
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
    // Aligned translations can be much shorter. A pixel offset would
    // land on a different pair or at the end of the translated chapter.
    const firstVisible = () => scroll.evaluate(node => {
      const top = node.getBoundingClientRect().top
      return Array.from(node.querySelector('.rk-prose').children)
        .find(block => block.getBoundingClientRect().bottom > top)?.textContent
    })
    for (let i = 0; i < 3; i++) {
      await click('reading-mode="parallel"')
      assert.match(await firstVisible(), /^Paragraph 47\./)
      await click('reading-mode="zh"')
      assert.equal(await firstVisible(), '译文47')
      await click('reading-mode="original"')
      assert.match(await firstVisible(), /^Paragraph 47\./)
    }
    // A study mode with controls but no generated body must not save 0%.
    for (const mode of ['mixed-en-zh', 'mixed-zh-en', 'annotate']) {
      await click('reading-mode="' + mode + '"')
      await locate('study-empty').waitFor()
    }
    await page.reload()
    await resume.click()
    await locate('study-empty').waitFor()
    await click('study-close')
    assert.match(await firstVisible(), /^Paragraph 47\./)
    // Near the end a shorter translation can't put the target at the top.
    // Keep the anchor until the reader actually scrolls in the new mode.
    await original.locator('p').nth(114).evaluate(p => p.scrollIntoView())
    assert.match(await firstVisible(), /^Paragraph 114\./)
    await click('reading-mode="zh"')
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await click('reading-mode="original"')
    assert.match(await firstVisible(), /^Paragraph 114\./)
    await click('reading-mode="zh"')
    await locate('zh-only').locator('p').nth(58).evaluate(p => p.scrollIntoView())
    await click('reading-mode="original"')
    assert.match(await firstVisible(), /^Paragraph 58\./)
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
    // Cover both a fresh panel and an uninterrupted session.
    if (lang === 'zh') {
      await page.reload()
      await locate('resume="alpha"').waitFor()
    }
    // Simulate a wall clock correction between books without changing
    // the system clock. The latest read must still win across a reload.
    await page.evaluate(() => {
      const now = Date.now
      Date.now = () => now() - 5000
    })
    await click('open-book="beta"')
    await click('open-chapter="2"')
    await original.waitFor()
    await back()
    await back()
    await locate('resume="beta"').waitFor()
    await page.reload()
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
    // The DSH library is available even when the browser has no local storage.
    durable = true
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
    const closing = page.waitForResponse(r => r.url().endsWith('/reading') && r.ok())
    await resume.click()
    await original.waitFor()
    await closing
    await page.reload()
    await locate('resume="alpha"').waitFor()
    assert.match(await alpha.locator('[data-readkit-read-count]').innerText(), /1\/2/)
    assert.equal(disk.get('alpha').last, 1)
    await resume.click()
    await original.waitFor()
    failSave = true
    await mark.click()
    await locate('save-warning').waitFor()
    assert.deepEqual(disk.get('alpha').completed, [1])
    failSave = false
    await page.reload()
    const retry = page.waitForResponse(r => r.url().endsWith('/reading') && r.ok())
    await resume.click()
    await original.waitFor()
    await retry
    const newer = { ...disk.get('alpha'), updated: Date.now() + 5000 }
    disk.set('alpha', newer)
    await mark.click()
    await locate('save-warning').waitFor()
    assert.match(await locate('save-warning').innerText(), /其他窗口|Another window/)
    assert.deepEqual(disk.get('alpha'), newer)
    assert.deepEqual(errors, [])
    markdown = '# 第 1 部分\r\n\r\n# 山谷渡口\r\n\r\n## 小径\r\n\r\nA quiet valley.\r\n\r\nC# and #tags'
    await page.reload()
    await click('open-book="beta"')
    await locate('search').fill('quiet')
    await click('search-submit')
    await click('result')
    await original.waitFor()
    assert.equal(await page.locator('.rk-opener-title').innerText(), '山谷渡口')
    assert.equal(await original.locator('h2').innerText(), '小径')
    assert.equal(await locate('hit').innerText(), 'quiet')
    assert.doesNotMatch(await original.innerText(), /第 1 部分|山谷渡口|##/)
    assert.match(await original.innerText(), /C# and #tags/)
    assert.deepEqual(errors, [])
    console.log(lang, 'resume, reflow, navigation, progress, preferences and deletion passed')
    await page.close()
  }
} finally {
  await browser.close()
}
