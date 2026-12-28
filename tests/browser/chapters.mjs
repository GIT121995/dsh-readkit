// Hold replies even after abort so stale callbacks must reject them. No external services.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, html, files } from './harness.mjs'

const browser = await chromium.launch({ headless: true })

async function exercise(script, lang, width) {
  const page = await browser.newPage({ viewport: { width, height: 760 } })
  page.setDefaultTimeout(12000)
  const scripts = { ...files, client: await readFile(script, 'utf8') }
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://readkit.test') return route.abort()
    const key = url.pathname.slice(1)
    if (!key) return route.fulfill({ contentType: 'text/html', body: html })
    if (!Object.hasOwn(scripts, key)) return route.abort()
    return route.fulfill({ contentType: 'text/javascript', body: scripts[key] })
  })
  await page.addInitScript(() => {
    const toc = [1, 2, 3].map(no => ({ no, title: 'Chapter ' + no }))
    const book = { id: 'alpha', title: 'Alpha', chapters: 3, done: 0, toc }
    const holds = window.holds = {}
    const sent = window.sent = []
    let generation = 0
    window.fetch = async (path, options = {}) => {
      const url = new URL(path, location.href)
      const params = url.searchParams
      const action = params.get('action') || url.pathname.split('/').at(-1)
      const no = Number(params.get('no'))
      const body = options.body && JSON.parse(options.body)
      const wait = async key => {
        const hold = holds[key] = { signal: options.signal }
        await new Promise(resolve => { hold.release = resolve })
      }
      switch (action) {
        case 'books': return Response.json({ books: [book] })
        case 'book': return Response.json(book)
        case 'scans': return Response.json({ jobs: [] })
        case 'illustrated': return Response.json({ editions: [] })
        case 'bookmarks':
          if (!body) return Response.json({ bookmarks: [] })
          sent.push([action, body.no, body.offset])
          await wait('bookmark')
          return Response.json({ ok: true, bookmark: { ...body, title: 'Saved' } })
        case 'search': {
          const q = params.get('q')
          if (q === 'old') await wait('search')
          return Response.json({ total: 1, results: [{ no: 1, offset: 0, length: 3, line: 1, match: q }] })
        }
        case 'chapter': {
          if (no === 2 && !holds.chapter) await wait('chapter')
          const text = 'new chapter ' + no
          return Response.json({ no, text, blocks: [text], title: 'Chapter ' + no, language: 'en' })
        }
        case 'config': return Response.json({ llm: { available: true } })
        case 'generate': {
          sent.push([action, body.no, body.mode, body.level, body.ratio])
          if (++generation === 2) await wait('generate')
          return Response.json({ result: { mode: body.mode, blocks: ['Study for ' + body.no] } })
        }
        case 'lookup':
          await wait('lookup')
          return Response.json({ entry: { word: body.word, meaning_zh: 'obsolete' } })
        case 'ask':
          sent.push([action, body.no, body.scope, body.messages.length])
          await wait('ask')
          return new Response('data: {"type":"done","text":"obsolete"}\n\n')
        default: throw Error('Unexpected request ' + path)
      }
    }
  })

  const el = key => page.locator('[data-readkit-' + key + ']')
  const click = key => el(key).first().click()
  const held = key => page.waitForFunction(name => !!window.holds[name]?.release, key)
  async function release(key, aborted = true) {
    const cancelled = await page.evaluate(async name => {
      const hold = window.holds[name]
      hold.release()
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return !!hold.signal?.aborted
    }, key)
    assert.equal(cancelled, aborted, key + ' cancellation')
  }
  await page.goto('http://readkit.test/?' + lang)
  await click('open-book')
  for (const text of ['old', 'new']) {
    await el('search').fill(text)
    await el('search').press('Enter')
    if (text === 'old') await held('search')
  }
  await el('result').filter({ hasText: 'new' }).waitFor()
  await release('search')
  assert.equal(await el('result').locator('mark').textContent(), 'new')
  await click('result')
  await el('original-text').waitFor()
  await click('bookmark-toggle')
  await held('bookmark')
  await click('next')
  await held('chapter')
  await click('next')
  await el('original-text').filter({ hasText: 'new chapter 3' }).waitFor()
  await release('chapter')
  await release('bookmark', false)
  assert.equal(await el('bookmark-toggle').getAttribute('aria-pressed'), 'false')
  assert.match(await el('original-text').textContent(), /new chapter 3/)
  // The lookup owns Escape and blocks chapter navigation until dismissed.
  await el('original-text').evaluate(root => {
    const node = document.createTreeWalker(root, NodeFilter.SHOW_TEXT).nextNode()
    const range = document.createRange()
    const offset = node.textContent.indexOf('chapter')
    range.setStart(node, offset)
    range.setEnd(node, offset + 7)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    node.parentElement.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  })
  await held('lookup')
  await el('lookup').waitFor()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Escape')
  await el('lookup').waitFor({ state: 'detached' })
  assert.match(await el('original-text').textContent(), /new chapter 3/)
  await page.keyboard.press('ArrowLeft')
  await el('original-text').filter({ hasText: 'new chapter 2' }).waitFor()
  await release('lookup')
  assert.equal(await el('lookup').count(), 0)
  await page.keyboard.press('ArrowRight')
  await el('original-text').filter({ hasText: 'new chapter 3' }).waitFor()
  await page.evaluate(() => window.getSelection().removeAllRanges())
  await click('ask')
  await held('ask')
  await page.keyboard.press('Escape')
  await el('ask-popup').waitFor({ state: 'detached' })
  await release('ask')
  await click('reading-mode="annotate"')
  await click('study-generate')
  await el('study-body').filter({ hasText: 'Study for 3' }).waitFor()
  await click('prev')
  await el('study-empty').waitFor()
  await click('study-generate')
  await held('generate')
  await click('prev')
  await el('study-empty').waitFor()
  await release('generate')
  assert.equal(await el('study-body').count(), 0)
  await click('reading-mode="original"')
  await el('original-text').filter({ hasText: 'new chapter 1' }).waitFor()
  assert.equal(await el('bookmark-toggle').getAttribute('aria-pressed'), 'true')
  await click('next')
  await el('original-text').filter({ hasText: 'new chapter 2' }).waitFor()
  await click('reading-mode="annotate"')
  await el('study-empty').waitFor()
  await click('next')
  await el('study-body').filter({ hasText: 'Study for 3' }).waitFor()
  const requests = await page.evaluate(() => window.sent)
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [
    ['bookmarks', 1, 0], ['ask', 3, 'chapter', 1],
    ['generate', 3, 'annotate', 'B1', null], ['generate', 2, 'annotate', 'B1', null],
  ])
  await page.close()
  console.log(script, lang, width, 'late replies, bookmark persistence and chapter sessions passed')
}

try {
  for (const script of process.argv.slice(2).concat('client.js')) {
    for (const [lang, width] of [['zh', 360], ['en', 520]]) await exercise(script, lang, width)
  }
} finally {
  await browser.close()
}
