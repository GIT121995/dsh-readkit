// Invoked by dsh-soak.py --browser. The sidebar shell is the same as
// reading.mjs, but every API call hits a disposable live DSH profile.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, html, files } from './harness.mjs'

let input = ''
for await (const chunk of process.stdin) input += chunk
const { origin, cookie, client, duration, file, screenshot, interrupt } = JSON.parse(input)
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
assert.ok(Number.isInteger(duration) && duration > 0)
files.client = await readFile(client, 'utf8')
const browser = await chromium.launch({ headless: true })
run: try {
  const page = await browser.newPage({ viewport: { width: 380, height: 740 } })
  page.setDefaultTimeout(15000)
  const context = page.context()
  const split = cookie.indexOf('=')
  await context.addCookies([{ name: cookie.slice(0, split), value: cookie.slice(split + 1), url: origin, httpOnly: true }])
  const session = await context.newCDPSession(page)
  const errors = []
  const visited = new Set()
  let saves = 0, searches = 0, cycles = 0, immersive = 0
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => {
    const url = new URL(response.url())
    if (!url.pathname.startsWith('/readkit/api/')) return
    if (!response.ok()) errors.push([url.pathname, response.status()])
    if (url.pathname.endsWith('/reading')) saves++
  })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html })
    const key = url.pathname.slice(1)
    if (Object.hasOwn(files, key)) return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: files[key] })
    if (key.startsWith('readkit/api/')) return route.continue()
    return route.abort()
  })
  const el = key => page.locator('[data-readkit-' + key + ']')
  const click = key => el(key).first().click()
  await page.goto(origin + '/?zh')
  await el('open-book').first().waitFor()
  const start = performance.now()
  if (file) {
    const ms = () => Math.round(performance.now()-start)
    const accepted = page.waitForResponse(r => r.url().includes('/readkit/api/import?'))
    await page.locator('input[type=file]').setInputFiles(file)
    assert.equal((await accepted).status(), 202)
    const ack = ms()
    async function paint(number) {
      const img = el('scan-page="' + number + '"')
      await img.waitFor()
      await img.evaluate(async image => {
        await image.decode()
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        if (image.naturalWidth < 300 || image.clientWidth < 250) throw Error('Unreadable image')
      })
      return ms()
    }
    const first = await paint(1)
    await el('scan-state="running"').waitFor()
    console.log(JSON.stringify({ ack, first }))
    if (screenshot) await page.screenshot({ path: screenshot })
    await click('scan-next')
    const second = await paint(2)
    await click('back')
    await click('open-book="book0"')
    await click('open-chapter="1"')
    await el('original-text').waitFor()
    assert.ok((await el('original-text').textContent()).includes('needle book0 1'))
    await page.reload()
    await click('scan-open')
    await el('scan-text').click({ timeout: 60000 })
    await page.waitForFunction(() => document.body.innerText.replace(/\s/g, '').includes('MarkPage0000'))
    const text = ms()
    if (interrupt) {
      assert.deepEqual(errors, [])
      console.log(JSON.stringify({ ack, first, second, text }))
      break run
    }
    await el('scan-state="ready"').waitFor({ timeout: 150000 })
    await click('scan-clear')
    await click('open-book="Scan"')
    await click('open-chapter="1"')
    await el('original-text').waitFor()
    assert.ok((await el('original-text').textContent()).replace(/\s/g, '').includes('MarkPage0000'))
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ ack, first, second, text, publishedRead: ms() }))
    break run
  }
  let report = 0
  const elapsed = () => (performance.now() - start) / 1000
  async function sample(kind) {
    const before = await session.send('Runtime.getHeapUsage')
    await session.send('HeapProfiler.collectGarbage')
    const after = await session.send('Runtime.getHeapUsage')
    const counters = await session.send('Memory.getDOMCounters')
    console.log(JSON.stringify({ kind, seconds: Math.round(elapsed()), cycles, searches, saves, immersive,
      before: before.usedSize, after: after.usedSize, ...counters }))
  }
  do {
    const id = 'book' + cycles % 12
    const no = (cycles + Math.floor(cycles / 12)) % 6 + 1
    if (process.env.READKIT_TEST_CLOCK_ROLLBACK === '1' && cycles === 1) {
      await page.evaluate(() => {
        const now = Date.now
        Date.now = () => now() - 5000
      })
      console.log(JSON.stringify({ kind: 'clock', offset: -5000 }))
    }
    const old = saves
    await click('open-book="' + id + '"')
    if (cycles % 3 === 0) {
      await el('search').fill('needle')
      await el('search').press('Enter')
      await el('result').nth(no - 1).click()
      await el('hit').first().waitFor()
      assert.equal(await el('hit').first().textContent(), 'needle')
      searches++
    } else await click('open-chapter="' + no + '"')
    await el('original-text').waitFor()
    assert.ok((await el('original-text').textContent()).includes('needle ' + id + ' ' + no))
    if (cycles % 5 === 0) {
      await click('immersive')
      await page.setViewportSize({ width: 1152, height: 800 })
      await el('immersive-state="on"').waitFor()
      immersive++
    }
    for (const ratio of [.15, .55, .8]) {
      await el('scroll').evaluate((node, ratio) => {
        if (node.scrollHeight <= node.clientHeight) throw Error('No scroll range')
        node.scrollTop = Math.round((node.scrollHeight - node.clientHeight) * ratio)
      }, ratio)
      await delay(180)
    }
    await delay(400)
    if (cycles % 5 === 0) {
      await click('immersive')
      await page.setViewportSize({ width: cycles % 2 ? 520 : 360, height: 740 })
    }
    await click('back')
    await el('bookview').waitFor()
    await click('back')
    await el('open-book').first().waitFor()
    try {
      await el('resume="' + id + '"').waitFor()
    } catch (error) {
      // Record only synthetic book IDs, timestamps and response statuses.
      const snapshot = await page.evaluate(async () => {
        const visible = document.querySelector('[data-readkit-resume]')?.getAttribute('data-readkit-resume')
        const response = await fetch('/readkit/api/books')
        const { books, readingUnavailable } = await response.json()
        return { visible, readingUnavailable, now: Date.now(),
          saved: books?.map(b => [b.id, b.reading?.updated, b.reading?.last]) }
      }).catch(e => String(e))
      console.error(JSON.stringify({ id, no, cycles, saves, old, errors, snapshot }))
      throw error
    }
    for (let i = 0; saves === old && i < 100; i++) await delay(50)
    assert.ok(saves > old, 'No progress write')
    assert.deepEqual(errors, [])
    visited.add(id + '/' + no)
    cycles++
    if (elapsed() >= report) {
      await sample('shelf')
      report += 60
    }
  } while (elapsed() < duration)
  await delay(1000)
  await sample('end')
  // Drop the synthetic origin's cached progress. A fresh English panel must
  // resume from DSH even when no reading history survives in this browser.
  const last = cycles - 1
  const id = 'book' + last % 12
  const no = (last + Math.floor(last / 12)) % 6 + 1
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('readkit.reading.')) localStorage.removeItem(key)
    }
  })
  await page.goto(origin + '/?en')
  await click('resume="' + id + '"')
  await el('original-text').waitFor()
  assert.ok((await el('original-text').textContent()).includes('needle ' + id + ' ' + no))
  await page.waitForFunction(() => {
    const node = document.querySelector('[data-readkit-scroll]')
    return node && node.scrollTop > 0
  })
  const ratio = await el('scroll').evaluate(node => node.scrollTop / (node.scrollHeight - node.clientHeight))
  assert.ok(Math.abs(ratio - .8) < .05, 'Unexpected resume ratio ' + ratio)
  const books = await page.evaluate(async () => (await (await fetch('/readkit/api/books')).json()).books)
  const positions = new Set()
  for (const book of books) {
    for (const [chapter, position] of Object.entries(book.reading?.positions ?? {})) {
      const key = book.id + '/' + chapter
      assert.ok(Math.abs(position.ratio - .8) < .05, key + ' saved ' + position.ratio)
      positions.add(key)
    }
  }
  assert.deepEqual(positions, visited)
  console.log(JSON.stringify({ kind: 'resume', id, no, ratio, verified: positions.size }))
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
