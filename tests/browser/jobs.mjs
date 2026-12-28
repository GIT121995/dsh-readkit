// Deterministic delayed responses. No model, timers or user data outside this page.
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chromium, files, html } from './harness.mjs'

const browser = await chromium.launch({ headless: true })
async function run(client, lang, dismiss) {
  const page = await browser.newPage({ viewport: { width: lang === 'zh' ? 360 : 520, height: 760 } })
  page.setDefaultTimeout(10000)
  const scripts = { ...files, client: await readFile(client, 'utf8') }
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url())
    if (origin !== 'http://readkit.test') return route.abort()
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html })
    if (pathname === '/sample') return route.fulfill({ contentType: 'text/html', body: 'Sample' })
    return Object.hasOwn(scripts, pathname.slice(1))
      ? route.fulfill({ contentType: 'text/javascript', body: scripts[pathname.slice(1)] })
      : route.abort()
  })
  await page.addInitScript(() => {
    const book = { id: 'demo', title: 'Demo', chapters: 1, toc: [{ no: 1, title: 'One' }] }
    const edition = { chapterNo: 1, edition: '01-v1', title: 'Edition', url: '/sample' }
    let ready = false
    window.fetch = async (path, options) => {
      const url = new URL(path, location.href)
      const action = url.searchParams.get('action') || url.pathname.split('/').at(-1)
      switch (action) {
        case 'books': return Response.json({ books: [book] })
        case 'book': return Response.json(book)
        case 'chapter': return Response.json({ no: 1, language: 'zh', text: '样书', blocks: ['样书'] })
        case 'bookmarks': return Response.json({ bookmarks: [] })
        case 'scans': return Response.json({ jobs: [] })
        case 'illustrated':
          if (ready && !window.release) await new Promise(resolve => { window.release = resolve })
          return Response.json({ editions: ready ? [edition] : [] })
        case 'illustrate':
          window.payload = JSON.parse(options.body)
          return Response.json({ ok: true, jobId: 'job-1' })
        case 'job':
          ready = true
          return Response.json({ ok: true, job: { status: 'done', result: edition } })
        default: throw Error(action)
      }
    }
  })
  const el = key => page.locator('[data-readkit-' + key + ']')
  await page.goto('http://readkit.test/?' + lang)
  for (const key of ['open-book', 'open-chapter', 'generate-illustration']) await el(key).click()
  await page.waitForFunction(() => !!window.release)
  assert.deepEqual(await page.evaluate(() => window.payload), { id: 'demo', no: 1, mode: 'story', style: 'deco-silhouette' })
  if (dismiss) await el('job-dismiss').click()
  await page.evaluate(async () => {
    window.release()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  if (dismiss) {
    assert.equal(await el('illustration').count(), 0, 'Dismissed job navigated after a delayed edition response')
    await el('original-text').waitFor()
  } else {
    await el('illustration').waitFor()
    await el('illustration-back').click()
    await el('open-illustration').waitFor()
  }
  assert.deepEqual(errors, [])
  await page.close()
  console.log(lang, dismiss ? 'dismissed' : 'opened', 'passed')
}
try {
  for (const lang of ['zh', 'en']) for (const dismiss of [false, true]) {
    await run(process.argv[2] || 'client.js', lang, dismiss)
  }
} finally {
  await browser.close()
}
