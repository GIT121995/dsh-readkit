// Real React, disposable origin, no model or speech service. Optionally pass
// the previous package's client.js to compare rendered states and requests.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, html, files } from './harness.mjs'

const browser = await chromium.launch({ headless: true })
const legacy = { id: 'old', en: 'valley', zh: '山谷', dueAt: null, phonetic: null,
  example_en: 'The valleys were quiet.', preview: { 3: '2d' } }
const other = { id: 'next', en: 'river', zh: '河流', sentence: 'The riverbank is wet.' }

async function run(client, lang, width) {
  const page = await browser.newPage({ viewport: { width, height: 740 } })
  page.setDefaultTimeout(10000)
  const requests = [], screens = [], errors = []
  page.on('pageerror', error => errors.push(error.message))
  const source = await readFile(client, 'utf8')
  const all = { ...files, client: source }
  let deletes = 0, grades = 0
  const dictionary = html.replace('locale: {', "locale: { getLocale: () => ({ active: location.search.slice(1) }),")
  await page.route('**/*', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== 'http://readkit.test') return route.abort()
    const key = url.pathname.slice(1)
    const reply = (json, status = 200) => route.fulfill({ json, status })
    if (!key) return route.fulfill({ contentType: 'text/html', body: dictionary })
    if (Object.hasOwn(all, key)) return route.fulfill({ contentType: 'text/javascript', body: all[key] })
    if (key === 'readkit/api/scans') return reply({ jobs: [] })
    if (key === 'readkit/api/books') return reply({ books: [] })
    if (key !== 'readkit/api/learning') return reply({})
    const action = url.searchParams.get('action')
    requests.push([req.method(), action, url.searchParams.get('lang'), url.searchParams.get('id'), req.postData()])
    if (action === 'vocab') {
      if (req.method() === 'DELETE') return ++deletes === 1 ? reply({ error: 'retry delete' }, 409) : reply({ ok: true })
      return reply({ items: [legacy, other] })
    }
    if (action === 'review') {
      if (req.method() === 'POST') return ++grades === 1 ? reply({ error: 'retry grade' }, 409) : reply({ ok: true })
      return reply({ cards: [legacy, other], stats: { total: 2, fresh: 1, due: 2 } })
    }
    return reply({ error: 'unexpected request' }, 400)
  })

  const el = key => page.locator('[data-readkit-' + key + ']')
  const click = key => el(key).first().click()
  const capture = async key => {
    const view = el(key)
    await view.waitFor()
    screens.push(await view.evaluate(node => node.outerHTML))
  }
  await page.goto('http://readkit.test/?' + lang)
  await click('appearance-menu')
  await click('font-size="larger"')
  await click('paragraph-spacing="smaller"')
  await capture('appearance-popover')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-readkit-appearance-menu'))
  await click('wordbook-open')
  await el('word-item').first().waitFor()
  assert.equal(await el('word-item').count(), 2)
  assert.match(await el('word-item').first().textContent(), /valley/)
  await capture('wordbook')
  await click('word-delete')
  await el('wordbook-error').waitFor()
  assert.equal(await el('word-item').count(), 2)
  await click('word-delete')
  await page.waitForFunction(() => document.querySelectorAll('[data-readkit-word-item]').length === 1)
  assert.match(await el('word-item').textContent(), /river/)
  await capture('wordbook')
  await click('learning-close')
  await click('review-open')
  await el('review-front').waitFor()
  assert.doesNotMatch(await el('review-front').textContent(), /valley/i)
  await capture('review')
  await click('review-show')
  assert.equal(await el('review-word').textContent(), 'valley')
  await capture('review')
  await click('review-grade="3"')
  await el('review-error').waitFor()
  assert.equal(await el('review-word').textContent(), 'valley')
  await click('review-grade="3"')
  await el('review-back').waitFor({ state: 'detached' })
  assert.doesNotMatch(await el('review-front').textContent(), /river/i)
  await click('review-show')
  assert.equal(await el('review-word').textContent(), 'river')
  await click('review-grade="4"')
  await capture('review-done')
  await click('learning-close')
  await el('wordbook-open').waitFor()
  assert.deepEqual(errors, [])
  assert.ok(requests.every(row => row[2] === lang))
  assert.deepEqual(requests.filter(row => row[0] === 'DELETE').map(row => row[3]), ['old', 'old'])
  assert.deepEqual(requests.filter(row => row[0] === 'POST').map(row => JSON.parse(row[4])),
    [{ id: 'old', grade: 3 }, { id: 'old', grade: 3 }, { id: 'next', grade: 4 }])
  await page.close()
  return { requests, screens }
}

try {
  for (const [lang, width] of [['zh', 360], ['en', 520]]) {
    const previous = process.argv[2] && await run(process.argv[2], lang, width)
    const result = await run('client.js', lang, width)
    if (previous) assert.deepEqual(result, previous)
    console.log({ lang, width, screens: result.screens.length, requests: result.requests.length, compared: !!previous })
  }
} finally {
  await browser.close()
}
