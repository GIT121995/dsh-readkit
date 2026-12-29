import { chromium, files, html } from './harness.mjs'
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { readingKeys, saveReading, shelfReading } from '../../reading.js'
import { retell } from '../../retell.js'
import assert from 'node:assert/strict'

files.client = await readFile('client.js', 'utf8')
const browser = await chromium.launch()
const root = await mkdtemp(path.join(tmpdir(), 'readkit-recovery-'))
try {
  const context = await browser.newContext({ viewport: { width: 380, height: 740 } })
  const toc = [{ no: 1, title: 'Valley' }]
  const book = { id: 'test', title: 'Test', chapters: 1, toc }
  const blocks = Array.from({ length: 120 }, (_, i) => i + '. ' + 'A quiet valley. '.repeat(12))
  const chapter = { no: 1, title: 'Valley', language: 'en', blocks, text: blocks.join('\n\n'), sourceHash: 'a'.repeat(64) }
  const dir = path.join(root, book.id)
  await mkdir(dir)
  await writeFile(path.join(dir, '00_meta.json'), JSON.stringify(book))
  const { readingKey, edition } = readingKeys(dir, book)
  book.readingKey = readingKey
  const disk = async () => (await shelfReading(root))[edition] ?? null
  const versions = async () => (await retell(root, dir, { action: 'list', no: 1,
    sourceHash: chapter.sourceHash }, async () => chapter)).versions
  let offline = false
  let writes = 0
  await context.route('**/*', async route => {
    const req = route.request()
    const action = new URL(req.url()).pathname.split('/').pop()
    if (!action) return route.fulfill({ contentType: 'text/html', body: html })
    if (Object.hasOwn(files, action)) return route.fulfill({ contentType: 'text/javascript', body: files[action] })
    if (action === 'reading' || action === 'retell') {
      const data = req.postDataJSON()
      try {
        if (action === 'retell') {
          assert.notEqual(data.action, 'check')
          const result = await retell(root, dir, data, async () => chapter)
          return route.fulfill({ json: { ok: true, ...result } })
        }
        if (offline) return route.fulfill({ status: 503, json: {} })
        const updated = await saveReading(root, dir, data)
        writes++
        return route.fulfill({ json: { ok: true, updated } })
      } catch (error) {
        if (error.status !== 409) throw error
        return route.fulfill({ status: 409, json: {} })
      }
    }
    if (action === 'books') return route.fulfill({ json: { books: [{ ...book, reading: await disk() }] } })
    const responses = { book, chapter,
      bookmarks: { bookmarks: [] }, illustrated: { editions: [] }, scans: { jobs: [] } }
    return route.fulfill({ json: responses[action] ?? {} })
  })
  const open = async (lang = 'zh') => {
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    await page.goto('http://readkit.test/?' + lang)
    return page
  }
  const el = (page, key) => page.locator('[data-readkit-' + key + ']')
  const page = await open()
  await el(page, 'open-book').click()
  const first = page.waitForResponse(r => r.url().endsWith('/reading'))
  await el(page, 'open-chapter').click()
  await first
  // Keep the idle timer busy, then lose the renderer without a pagehide.
  const crash = async target => {
    const session = await context.newCDPSession(target)
    // Terminate the renderer without pagehide or waiting for a crash dump.
    // Playwright must still report an actual renderer crash.
    const crashed = target.waitForEvent('crash', { timeout: 60_000 })
    void session.send('Page.navigate', { url: 'chrome://kill' }).catch(() => {})
    await crashed
    await target.close()
  }
  const elapsed = await el(page, 'scroll').evaluate(async node => {
    const start = performance.now()
    for (let i = 1; i <= 60; i++) {
      node.scrollTop = (node.scrollHeight - node.clientHeight) * i / 75
      await new Promise(resolve => setTimeout(resolve, 60))
    }
    return performance.now() - start
  })
  await crash(page)
  const saved = (await disk()).positions[1]?.ratio
  console.log({ writes, saved })
  assert.ok(saved > .3 && saved <= .81)
  assert.ok(writes >= 3 && writes <= 2 + Math.floor(elapsed / 1500))
  const next = await open()
  await next.evaluate(() => localStorage.clear())
  await next.reload()
  await el(next, 'resume').click()
  await el(next, 'original-text').waitFor()
  const ratio = target => el(target, 'scroll').evaluate(node => node.scrollTop / (node.scrollHeight - node.clientHeight))
  assert.ok(Math.abs(await ratio(next) - saved) < .01)

  // A failed write should survive a crash when the disk revision still matches.
  offline = true
  await el(next, 'scroll').evaluate(node => { node.scrollTop = (node.scrollHeight - node.clientHeight) * .92 })
  await el(next, 'save-warning').waitFor()
  await crash(next)
  offline = false
  const a = await open()
  const retry = a.waitForResponse(r => r.url().endsWith('/reading') && r.ok())
  await el(a, 'resume').click()
  await retry
  assert.ok(Math.abs((await disk()).positions[1].ratio - .92) < .01)

  // A second window advances the disk revision. The first must not undo it.
  const b = await open('en')
  const newer = b.waitForResponse(r => r.url().endsWith('/reading') && r.ok())
  await el(b, 'resume').click()
  await newer
  const winner = await disk()
  offline = true
  await el(b, 'scroll').evaluate(node => { node.scrollTop = (node.scrollHeight - node.clientHeight) * .56 })
  await el(b, 'save-warning').waitFor()
  offline = false
  await el(a, 'mark-read').click()
  await el(a, 'save-warning').waitFor()
  assert.match(await el(a, 'save-warning').innerText(), /其他窗口/)
  assert.deepEqual(await disk(), winner)

  const edit = async target => {
    await el(target, 'retell').click()
    const field = el(target, 'retell-sheet').locator('textarea:not([readonly])')
    await field.waitFor()
    return field
  }
  const left = await edit(a)
  const right = await edit(b)
  await left.fill('甲的草稿')
  const expected = []
  for (let i = 1; i <= 12; i++) {
    const text = 'Review ' + i + ' · 山谷'
    expected.push(text)
    await right.fill(text)
    await el(b, 'retell-save').click()
    await el(b, 'retell-sheet').locator('summary').nth(i - 1).waitFor()
  }
  const history = await versions()
  assert.deepEqual(history.map(v => v.text), expected)
  await el(a, 'retell-save').click()
  await el(a, 'retell-sheet').getByRole('alert').waitFor()
  assert.match(await el(a, 'retell-sheet').getByRole('alert').innerText(), /版本已更新/)
  assert.equal(await left.inputValue(), '甲的草稿')
  assert.deepEqual(await versions(), history)
  await el(a, 'retell-close').click()
  const reopened = await edit(a)
  assert.equal(await reopened.inputValue(), '甲的草稿')
  await reopened.fill('合并后的修订')
  await el(a, 'retell-save').click()
  await el(a, 'retell-sheet').locator('summary').nth(12).waitFor()
  const final = await versions()
  assert.deepEqual(final.slice(0, 12), history)
  assert.equal(final[12].text, '合并后的修订')
  await crash(b)
  const fresh = await open()
  const recoveredWrite = fresh.waitForResponse(r => r.url().endsWith('/reading') && r.ok())
  await el(fresh, 'resume').click()
  await el(fresh, 'original-text').waitFor()
  const recovered = await ratio(fresh)
  console.log({ recovered })
  assert.ok(Math.abs(recovered - .56) < .01)
  await recoveredWrite
  assert.ok(Math.abs((await disk()).positions[1].ratio - .56) < .01)
  console.log('Crash recovery, offline retry, stale progress, 13 revisions and draft conflict passed')
} finally {
  await browser.close()
  await rm(root, { recursive: true, force: true })
}
