#!/usr/bin/env node
/**
 * Reproducible readkit demo recorder.
 *
 *   node demo/record-demo.mjs [--locale zh|en|both] [--warm-cache]
 *                             [--keep-temp] [--playwright <module>]
 *
 * What this does:
 *   1. Copies demo/library to a temporary work directory (the real demo
 *      library is never mounted or modified).
 *   2. Starts a local fake-DSH bridge that mounts the repository's real
 *      readkit Host plugin (index.js / learning.js and all /readkit/api
 *      routes). The only faked services are the optional DSH ones: LLM,
 *      default model and TTS. No network, no real model.
 *   3. Serves the real client.js inside demo/page (a clean presentation shell
 *      with step captions) and records it with Playwright in headless Chromium.
 *   4. Keeps the pre-generated learning cache from firing any LLM call during
 *      recording (the fake LLM throws if it is called after warm-up).
 *   5. Encodes the captured frames into GIFs with the vendored gifenc encoder
 *      (no ffmpeg / gifski / ImageMagick needed) and writes:
 *         demo/media/readkit-demo.zh.gif
 *         demo/media/readkit-demo.en.gif
 *         demo/media/readkit-demo.zh.png   (first-frame poster)
 *         demo/media/readkit-demo.en.png
 *
 * Requirements:
 *   - Node.js 20+
 *   - Playwright with Chromium (not vendored). Point at it with --playwright
 *     or DEMO_PLAYWRIGHT, or install it where Node can resolve "playwright".
 *       npm install playwright && npx playwright install chromium
 *
 * Cache regeneration (after editing the demo book):
 *   node demo/record-demo.mjs --warm-cache
 * This regenerates demo/library/.readkit/learning-cache.json and
 * demo/library/.readkit/learning.json through the real Host API using the
 * deterministic fake LLM, then records. Without --warm-cache the baseline
 * cache is only read (a temp copy is warmed if it is missing/stale).
 */
import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createFakeDsh } from './harness/fake-dsh.mjs'
import { createHttpClient, loadHostPlugin, startBridge } from './harness/host.mjs'
import { decodePng } from './harness/png.mjs'
import { encodeGifFromPngs, inspectGif } from './harness/gif.mjs'

const demoDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.dirname(demoDir)
const librarySource = path.join(demoDir, 'library')
const mediaDir = path.join(demoDir, 'media')
const tmpRoot = path.join(demoDir, '.tmp')
const demoConfigPath = path.join(demoDir, 'demo.json')
const PAGE = { width: 1200, height: 720 }
const CAPTURE_GAP_MS = 30
// GitHub's Camo image proxy rejects images over 5 MiB with HTTP 404.
const MAX_GIF_BYTES = 5 * 1024 * 1024

const WORD_CARDS = [
  {
    en: 'dusk',
    zh: '黄昏；傍晚',
    phonetic: '/dʌsk/',
    pos: 'n.',
    sentence: 'Xiaoman often asked him why the clock had to strike at dusk.',
    example_en: 'The clock strikes at dusk.',
    example_zh: '钟在黄昏敲响。',
    mnemonic: 'dusk：天色一暗，黄昏就到了。',
  },
  {
    en: 'apprentice',
    zh: '学徒',
    phonetic: '/əˈprentɪs/',
    pos: 'n.',
    sentence: 'Master and apprentice lit a lamp among the gears.',
    example_en: 'The apprentice repaired the clock.',
    example_zh: '学徒修好了那只钟。',
    mnemonic: 'apprentice：跟着师傅学手艺的学徒。',
  },
  {
    en: 'hairspring',
    zh: '游丝',
    phonetic: '/ˈheərsprɪŋ/',
    pos: 'n.',
    sentence: "His ears were finer than a watch's hairspring.",
    example_en: 'The hairspring is finer than a hair.',
    example_zh: '游丝比一根头发还细。',
    mnemonic: 'hair + spring：细如发丝的游丝。',
  },
]

function log(message) { process.stdout.write(`${message}\n`) }

function parseArgs(argv) {
  const options = {
    locales: ['zh', 'en'],
    warmCache: false,
    keepTemp: false,
    playwright: '',
    evidenceDir: '',
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--warm-cache') options.warmCache = true
    else if (arg === '--keep-temp') options.keepTemp = true
    else if (arg === '--locale') {
      const value = argv[i + 1]
      i += 1
      if (value === 'both') options.locales = ['zh', 'en']
      else if (value === 'zh' || value === 'en') options.locales = [value]
      else throw new Error(`--locale expects zh, en or both (got ${JSON.stringify(value)})`)
    } else if (arg === '--playwright') {
      options.playwright = argv[i + 1] ?? ''
      i += 1
    } else if (arg === '--evidence') {
      options.evidenceDir = argv[i + 1] ?? ''
      i += 1
    } else {
      throw new Error(`unknown argument: ${arg} (try --help)`)
    }
  }
  return options
}

function printHelp() {
  log(`Usage: node demo/record-demo.mjs [options]

Options:
  --locale zh|en|both   Locale(s) to record (default: both)
  --warm-cache          Regenerate demo/library/.readkit caches through the
                        real Host API + deterministic fake LLM, then record
  --keep-temp           Keep the temporary library copy and captured frames
  --playwright <path>   Path to a Playwright module (or its index.mjs)
  --evidence <dir>      Also save named screenshots of each storyboard scene
  --help                Show this help

Environment:
  DEMO_PLAYWRIGHT       Same as --playwright
`)
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

async function hashIfExists(file) {
  try {
    return sha256(await readFile(file))
  } catch {
    return null
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// ---------------------------------------------------------------- Playwright

async function importPlaywright(explicit) {
  const specs = []
  if (explicit) specs.push(explicit)
  if (process.env.DEMO_PLAYWRIGHT) specs.push(process.env.DEMO_PLAYWRIGHT)
  if (process.env.PLAYWRIGHT_MODULE) specs.push(process.env.PLAYWRIGHT_MODULE)
  const tried = []
  for (const spec of specs) {
    let resolved = spec
    try {
      if (path.isAbsolute(spec) || spec.startsWith('.') || /[\\/]/.test(spec)) {
        resolved = path.resolve(spec)
        if (!existsSync(resolved)) continue
        // Accept a package directory as well as a file.
        try {
          const probe = await import(pathToFileURL(resolved).href)
          if (probe?.chromium || probe?.default?.chromium) return probe
        } catch {
          // fall through to /index.mjs
        }
        if (!resolved.endsWith('.mjs') && !resolved.endsWith('.js')) {
          const indexFile = path.join(resolved, 'index.mjs')
          if (existsSync(indexFile)) {
            const mod = await import(pathToFileURL(indexFile).href)
            if (mod?.chromium || mod?.default?.chromium) return mod
          }
        }
        const mod = await import(pathToFileURL(resolved).href)
        if (mod?.chromium || mod?.default?.chromium) return mod
      } else {
        const mod = await import(spec)
        if (mod?.chromium || mod?.default?.chromium) return mod
      }
    } catch (error) {
      tried.push(`${spec}: ${error?.message ?? error}`)
    }
  }
  try {
    const mod = await import('playwright')
    if (mod?.chromium || mod?.default?.chromium) return mod
  } catch (error) {
    tried.push(`playwright: ${error?.message ?? error}`)
  }
  throw new Error(
    'Playwright is required to record the demo GIFs but could not be loaded.\n'
    + '  Install it outside this repository:\n'
    + '    npm install playwright\n'
    + '    npx playwright install chromium\n'
    + '  Then point this script at it:\n'
    + '    node demo/record-demo.mjs --playwright <path>/node_modules/playwright/index.mjs\n'
    + '  or set DEMO_PLAYWRIGHT=<same path>.\n'
    + (tried.length ? `  Tried:\n    ${tried.join('\n    ')}\n` : ''),
  )
}

// ---------------------------------------------------------------- demo data

async function readDemo() {
  if (!existsSync(demoConfigPath)) {
    throw new Error(
      `demo/demo.json is missing. The demo needs the bundled book library `
      + `(demo/library/clockkeeper) and demo/demo.json before it can record.`,
    )
  }
  const demo = JSON.parse(await readFile(demoConfigPath, 'utf8'))
  const bookDir = path.join(librarySource, demo.bookId)
  const metaPath = path.join(bookDir, '00_meta.json')
  if (!demo.bookId || !existsSync(metaPath)) {
    throw new Error(
      `demo/library/${demo.bookId}/00_meta.json is missing. `
      + 'The demo library is required (the recorder never uses a personal library).',
    )
  }
  const meta = JSON.parse(await readFile(metaPath, 'utf8'))
  const chapterNo = Number(demo.chapterNo ?? 1)
  const tocEntry = (meta.toc ?? []).find((item) => Number(item.no) === chapterNo)
  if (!tocEntry) throw new Error(`chapter ${chapterNo} is not in demo/library/${demo.bookId}/00_meta.json`)
  return {
    demo,
    meta,
    bookId: demo.bookId,
    bookTitle: demo.bookTitle || meta.book || demo.bookId,
    chapterNo,
    chapterFile: path.basename(demo.chapterFile || tocEntry.file),
    chapterTitle: demo.chapterTitle || tocEntry.title || '',
    lookupWord: demo.lookupWord || 'pendulum',
    level: String(demo.level || 'B1'),
    ratio: Number.isInteger(demo.ratio) ? demo.ratio : 12,
    mixedDirection: demo.mixedDirection === 'en-zh' ? 'en-zh' : 'zh-en',
  }
}

async function computeCacheKeys(info) {
  const bookDir = path.join(librarySource, info.bookId)
  const chapterBytes = await readFile(path.join(bookDir, 'chapters', info.chapterFile))
  const chapterHash = sha256(chapterBytes)
  const translationDir = path.join(bookDir, 'translations', 'zh')
  const manifest = JSON.parse(await readFile(path.join(translationDir, '00_translation.json'), 'utf8'))
  const record = manifest?.chapters?.[String(info.chapterNo)]
  if (!record || record.status !== 'ready') {
    throw new Error(`demo/library/${info.bookId} has no ready zh translation for chapter ${info.chapterNo}`)
  }
  const translationFile = path.basename(String(record.file ?? info.chapterFile))
  const translationBytes = await readFile(path.join(translationDir, translationFile))
  const translationHash = sha256(translationBytes)
  const base = `${info.bookId}|${info.chapterNo}|`
  const generated = {
    'annotate zh': `${base}annotate|${info.level}|null|original|${chapterHash}`,
    'annotate en': `${base}annotate|${info.level}|null|original|${chapterHash}|en`,
    'mixed zh-en': `${base}mixed|${info.level}|${info.ratio}|translation|${translationHash}`,
    'mixed en-zh': `${base}mixed|${info.level}|${info.ratio}|original|${chapterHash}|en-zh`,
  }
  const lookups = {
    'lookup zh': info.lookupWord.toLowerCase(),
    'lookup en': `${info.lookupWord.toLowerCase()}|en`,
  }
  return { generated, lookups, chapterHash, translationHash, translationFile }
}

async function cacheStatus(libraryDir, keys) {
  const cachePath = path.join(libraryDir, '.readkit', 'learning-cache.json')
  const learningPath = path.join(libraryDir, '.readkit', 'learning.json')
  let cache = null
  try { cache = JSON.parse(await readFile(cachePath, 'utf8')) } catch { cache = null }
  let learning = null
  try { learning = JSON.parse(await readFile(learningPath, 'utf8')) } catch { learning = null }
  const missing = []
  if (!cache) missing.push('learning-cache.json (missing or unreadable)')
  else {
    if (cache.schemaVersion !== 1) missing.push('learning-cache.json schemaVersion=1')
    for (const [name, key] of Object.entries(keys.lookups)) {
      if (!cache.lookups || !cache.lookups[key]) missing.push(`cache ${name}: ${key}`)
    }
    for (const [name, key] of Object.entries(keys.generated)) {
      if (!cache.generated || !cache.generated[key]) missing.push(`cache ${name}: ${key}`)
    }
  }
  if (!learning || !Array.isArray(learning.words) || learning.words.length < 2) {
    missing.push('learning.json with at least two wordbook cards')
  }
  return { cache, learning, missing }
}

// ---------------------------------------------------------------- warm-up

function isJsonOk(response) {
  return response.status >= 200 && response.status < 300 && response.body && !response.body.error
}

async function warmCaches(client, info) {
  log('Warming learning caches through the real Host API (deterministic fake LLM)...')
  const lookups = [
    ['zh', info.lookupWord],
    ['en', info.lookupWord],
  ]
  for (const [lang, word] of lookups) {
    const response = await client.postJson(`/readkit/api/learning?action=lookup&lang=${lang}`, { word })
    if (!isJsonOk(response)) {
      throw new Error(`cache warm-up lookup (${lang}) failed: HTTP ${response.status} ${response.text.slice(0, 400)}`)
    }
    log(`  lookup ${lang}: ${response.body.cached ? 'already cached' : 'generated'} (${word})`)
  }
  const generates = [
    ['zh', 'annotate', null, 'annotate zh'],
    ['en', 'annotate', null, 'annotate en'],
    ['zh', 'mixed', 'zh-en', 'mixed zh-en'],
    ['en', 'mixed', 'en-zh', 'mixed en-zh'],
  ]
  for (const [lang, mode, direction, label] of generates) {
    const body = { id: info.bookId, no: info.chapterNo, mode, level: info.level }
    if (mode === 'mixed') {
      body.ratio = info.ratio
      body.direction = direction
    }
    const response = await client.postJson(`/readkit/api/learning?action=generate&lang=${lang}`, body)
    if (!isJsonOk(response)) {
      throw new Error(`cache warm-up ${label} failed: HTTP ${response.status} ${response.text.slice(0, 600)}`)
    }
    const result = response.body.result
    const marks = Array.isArray(result?.blocks)
      ? result.blocks.reduce((sum, block) => sum + (String(block).match(/\[\[/g) ?? []).length, 0)
      : 0
    log(`  generate ${label}: ${response.body.cached ? 'already cached' : 'generated'}, ${marks} marks`)
  }
  const source = {
    bookId: info.bookId,
    bookTitle: info.bookTitle,
    chapterNo: info.chapterNo,
    chapterTitle: info.chapterTitle,
  }
  for (const card of WORD_CARDS) {
    const response = await client.postJson('/readkit/api/learning?action=vocab', {
      ...card,
      source,
    })
    if (!isJsonOk(response)) {
      throw new Error(`wordbook warm-up failed for ${card.en}: HTTP ${response.status} ${response.text.slice(0, 400)}`)
    }
    log(`  wordbook ${card.en}: ${response.body.duplicate ? 'already present' : 'added'}`)
  }
}

async function verifyCacheHits(client, info, fakeState) {
  log('Checking that every recorded interaction is a cache hit...')
  const checks = []
  for (const [lang, word] of [['zh', info.lookupWord], ['en', info.lookupWord]]) {
    checks.push({
      label: `lookup ${lang}`,
      url: `/readkit/api/learning?action=lookup&lang=${lang}`,
      body: { word },
      cached: (body) => body?.cached === true,
    })
  }
  for (const [lang, mode, direction, label] of [
    ['zh', 'annotate', null, 'annotate zh'],
    ['en', 'annotate', null, 'annotate en'],
    ['zh', 'mixed', 'zh-en', 'mixed zh-en'],
    ['en', 'mixed', 'en-zh', 'mixed en-zh'],
  ]) {
    const body = { id: info.bookId, no: info.chapterNo, mode, level: info.level }
    if (mode === 'mixed') {
      body.ratio = info.ratio
      body.direction = direction
    }
    checks.push({
      label: `generate ${label}`,
      url: `/readkit/api/learning?action=generate&lang=${lang}`,
      body,
      cached: (result) => result?.cached === true,
    })
  }
  const before = fakeState.streamCalls
  for (const check of checks) {
    const response = await client.postJson(check.url, check.body)
    if (!isJsonOk(response)) {
      throw new Error(`${check.label} cache check failed: HTTP ${response.status} ${response.text.slice(0, 400)}`)
    }
    if (!check.cached(response.body)) {
      throw new Error(
        `${check.label} was not served from the learning cache. `
        + 'Run `node demo/record-demo.mjs --warm-cache` to regenerate demo/library/.readkit.',
      )
    }
    log(`  ${check.label}: cached`)
  }
  const during = fakeState.streamCalls - before
  if (during !== 0) throw new Error(`cache checks unexpectedly called the LLM ${during} time(s)`)
}

// ---------------------------------------------------------------- recording

async function pulseAt(page, locator) {
  const box = await locator.boundingBox().catch(() => null)
  if (!box) return
  await page.evaluate(({ x, y }) => {
    if (window.__demo && typeof window.__demo.pulse === 'function') window.__demo.pulse(x, y)
  }, { x: box.x + box.width / 2, y: box.y + box.height / 2 }).catch(() => {})
}

async function recordLocale({ browser, origin, locale, info, fakeState, evidenceDir }) {
  log(`Recording ${locale}...`)
  const context = await browser.newContext({
    viewport: { ...PAGE },
    deviceScaleFactor: 1,
    colorScheme: 'light',
    locale: locale === 'en' ? 'en-US' : 'zh-CN',
    reducedMotion: 'no-preference',
  })
  const page = await context.newPage()
  const pageErrors = []
  const consoleErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error?.stack ?? error)))
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })

  const hold = (ms) => sleep(ms)
  const setStep = (index) => page.evaluate((value) => window.__demo.setStep(value), index)
  const snapshot = async (name) => {
    if (!evidenceDir) return
    await mkdir(evidenceDir, { recursive: true })
    await page.screenshot({ path: path.join(evidenceDir, `${locale}-${name}.png`), type: 'png' })
  }
  const click = async (locator, options) => {
    await pulseAt(page, locator)
    await locator.click(options)
  }

  let recording = false
  let captureLoop = null
  const frames = []
  try {
    await page.goto(`${origin}/?locale=${locale}`, { waitUntil: 'load', timeout: 60_000 })
    await page.waitForFunction(() => window.__DEMO_READY__ === true, null, { timeout: 30_000 })
    const bootError = await page.evaluate(() => window.__READKIT_ERROR__ || null)
    if (bootError) throw new Error(`demo page failed to boot: ${bootError}`)

    // The shelf needs the books API; wait for the demo book row to exist.
    const bookRow = page.locator('#pane button').filter({ hasText: info.bookTitle }).first()
    await bookRow.waitFor({ state: 'visible', timeout: 20_000 })
    await setStep(0)
    await hold(120)

    recording = true
    captureLoop = (async () => {
      while (recording) {
        const png = await page.screenshot({ type: 'png' })
        frames.push({ png, at: Date.now() })
        if (!recording) break
        if (CAPTURE_GAP_MS > 0) await sleep(CAPTURE_GAP_MS)
      }
    })()

    const streamBefore = fakeState.streamCalls
    const ttsBefore = fakeState.synthesizeCalls

    // 1. Shelf: demo book on the real panel.
    await hold(700)
    await snapshot('01-shelf')

    // 2. Open the book -> chapter list.
    await click(bookRow)
    await page.waitForSelector('[data-readkit-search]', { timeout: 15_000 })
    await setStep(1)
    await hold(700)
    await snapshot('02-chapters')

    // 3. Open chapter 1 -> real reader, original text.
    const chapterRow = page.locator(`button[data-chapter="${info.chapterNo}"]`)
      .filter({ hasText: info.chapterTitle })
      .first()
    await chapterRow.waitFor({ state: 'visible', timeout: 15_000 })
    await click(chapterRow)
    await page.waitForSelector('[data-readkit-original-text]', { timeout: 15_000 })
    await setStep(1)
    await hold(950)
    await snapshot('03-original')

    // 3. Reading appearance: the whole panel follows paper/white/green/night,
    // and the same popover changes text size and paragraph gap.
    await setStep(2)
    await hold(200)
    const openAppearance = async () => {
      await click(page.locator('[data-readkit-appearance-menu]'))
      await page.waitForSelector('[data-readkit-appearance-popover]', { timeout: 10_000 })
    }
    await openAppearance()
    await hold(400)
    await snapshot('04-appearance-menu')
    for (const [index, theme] of ['white', 'green', 'night', 'paper'].entries()) {
      if (index > 0) {
        await openAppearance()
        await hold(80)
      }
      await click(page.locator(`[data-readkit-theme-option="${theme}"]`))
      await page.waitForFunction(
        (value) => document.querySelector('[data-readkit-panel]')?.getAttribute('data-readkit-theme') === value,
        theme,
        { timeout: 10_000 },
      )
      await hold(theme === 'paper' ? 200 : 320)
      await snapshot(`05-appearance-${theme}`)
    }
    await openAppearance()
    await hold(100)
    await click(page.locator('[data-readkit-font-size="larger"]'))
    await click(page.locator('[data-readkit-paragraph-spacing="larger"]'))
    await hold(500)
    await snapshot('06-appearance-type')
    await click(page.locator('[data-readkit-font-size="smaller"]'))
    await click(page.locator('[data-readkit-paragraph-spacing="smaller"]'))
    await hold(160)
    await page.keyboard.press('Escape')
    await page.waitForSelector('[data-readkit-appearance-popover]', { state: 'detached', timeout: 10_000 })
    await hold(220)

    // 4. Chinese translation mode.
    await click(page.locator('[data-readkit-reading-mode="zh"]'))
    await page.waitForSelector('[data-readkit-zh-only]', { timeout: 15_000 })
    await setStep(3)
    await hold(1050)
    await snapshot('07-translation')

    // 5. Back to English, double-click the lookup word -> cached word card.
    await click(page.locator('[data-readkit-reading-mode="original"]'))
    await page.waitForSelector('[data-readkit-original-text]', { timeout: 15_000 })
    await setStep(4)
    await hold(350)
    const selected = await page.evaluate((word) => window.__demo.selectWord(word), info.lookupWord)
    if (!selected || !selected.ok) {
      throw new Error(`could not select "${info.lookupWord}" in the chapter text: ${JSON.stringify(selected)}`)
    }
    await page.waitForSelector('[data-readkit-lookup-meaning]', { timeout: 15_000 })
    await hold(1450)
    await snapshot('08-lookup')

    // 6. Mixed reading from the six-mode rail, in both directions, cached.
    await click(page.locator('[data-readkit-lookup-close]'))
    await page.waitForSelector('[data-readkit-lookup]', { state: 'detached', timeout: 10_000 })
    const firstMode = info.mixedDirection === 'en-zh' ? 'mixed-en-zh' : 'mixed-zh-en'
    const secondMode = firstMode === 'mixed-zh-en' ? 'mixed-en-zh' : 'mixed-zh-en'
    await click(page.locator(`[data-readkit-reading-mode="${firstMode}"]`))
    await page.waitForSelector('[data-readkit-study]', { timeout: 15_000 })
    await page.waitForSelector('[data-readkit-study-generate]:not([disabled])', { timeout: 15_000 })
    await setStep(5)
    await page.locator('[data-readkit-study-level]').selectOption(info.level)
    await page.locator('[data-readkit-study-ratio]').evaluate((element, value) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(element, String(value))
      element.dispatchEvent(new Event('input', { bubbles: true }))
      element.dispatchEvent(new Event('change', { bubbles: true }))
    }, info.ratio)
    await hold(250)
    await click(page.locator('[data-readkit-study-generate]'))
    await page.waitForSelector('[data-readkit-study-body]', { timeout: 15_000 })
    await hold(900)
    await snapshot('09-mixed-first')

    const bodyBefore = await page.locator('[data-readkit-study-body]').innerText()
    await click(page.locator(`[data-readkit-reading-mode="${secondMode}"]`))
    await page.waitForSelector('[data-readkit-study-body]', { state: 'detached', timeout: 10_000 })
    await page.waitForSelector('[data-readkit-study-generate]:not([disabled])', { timeout: 15_000 })
    await hold(160)
    await click(page.locator('[data-readkit-study-generate]'))
    await page.waitForFunction(
      (previous) => {
        const body = document.querySelector('[data-readkit-study-body]')
        return Boolean(body) && body.innerText !== previous
      },
      bodyBefore,
      { timeout: 15_000 },
    )
    await hold(1000)
    await snapshot('10-mixed-second')

    // 7. Illustrated edition inside the reader panel.
    await click(page.locator('[data-readkit-reading-mode="original"]'))
    await page.waitForSelector('[data-readkit-study]', { state: 'detached', timeout: 10_000 })
    await page.waitForSelector('[data-readkit-open-illustration]', { timeout: 15_000 })
    await setStep(6)
    await hold(250)
    await click(page.locator('[data-readkit-open-illustration]'))
    await page.waitForSelector('[data-readkit-illustration-frame]', { timeout: 15_000 })
    await page.frameLocator('[data-readkit-illustration-frame]').locator('svg').first()
      .waitFor({ state: 'visible', timeout: 15_000 })
    // Scroll the edition iframe to the cover illustration so the recorded
    // frame shows one of the original SVGs, not only the edition title.
    const editionFrame = page.frames().find((item) => item.url().includes('/readkit/editions'))
    if (editionFrame) {
      await editionFrame.waitForLoadState('load').catch(() => {})
      await editionFrame.evaluate(() => {
        const figure = document.querySelector('figure.cover-art') || document.querySelector('figure')
        if (!figure) return
        const top = figure.getBoundingClientRect().top + window.scrollY
        window.scrollTo(0, Math.max(0, top - 4))
      }).catch(() => {})
    }
    await hold(1500)
    await snapshot('11-illustration')

    // 8. End card.
    await setStep(7)
    await page.evaluate(() => window.__demo.showEndCard(true))
    await hold(1600)
    await snapshot('12-end')

    const streamDuring = fakeState.streamCalls - streamBefore
    const ttsDuring = fakeState.synthesizeCalls - ttsBefore
    recording = false
    const endAt = Date.now()
    await captureLoop

    if (streamDuring !== 0) {
      throw new Error(`the ${locale} recording called the fake LLM ${streamDuring} time(s); interactions should be cache hits`)
    }
    if (ttsDuring !== 0) {
      throw new Error(`the ${locale} recording called fake TTS ${ttsDuring} time(s)`)
    }
    if (pageErrors.length) {
      throw new Error(`page error(s) while recording ${locale}:\n${pageErrors.join('\n')}`)
    }
    if (consoleErrors.length) {
      log(`  note: browser console reported ${consoleErrors.length} error(s):`)
      for (const message of consoleErrors.slice(0, 5)) log(`    ${message.slice(0, 300)}`)
    }
    return { frames, endAt, streamDuring, ttsDuring }
  } finally {
    recording = false
    if (captureLoop) await captureLoop.catch(() => {})
    await context.close()
  }
}

function dedupeFrames(frames, endAt) {
  const kept = []
  for (let i = 0; i < frames.length; i += 1) {
    const nextAt = i + 1 < frames.length ? frames[i + 1].at : endAt
    const duration = Math.max(50, nextAt - frames[i].at)
    const hash = sha256(frames[i].png)
    const last = kept[kept.length - 1]
    if (last && last.hash === hash) last.delay += duration
    else kept.push({ png: frames[i].png, hash, delay: duration })
  }
  return kept
}

async function verifyGifWithBrowser(browser, origin, urlPath, expected) {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await page.goto(`${origin}/demo.json`, { waitUntil: 'load', timeout: 30_000 })
    const result = await page.evaluate(async (source) => {
      if (typeof ImageDecoder === 'undefined') return { supported: false }
      const response = await fetch(source)
      const data = await response.arrayBuffer()
      const decoder = new ImageDecoder({ data, type: 'image/gif' })
      try {
        await decoder.tracks.ready
        const track = decoder.tracks.selectedTrack
        const decoded = await decoder.decode({ frameIndex: 0 })
        const info = {
          supported: true,
          frameCount: track.frameCount,
          width: decoded.image.displayWidth,
          height: decoded.image.displayHeight,
        }
        decoded.image.close()
        return info
      } finally {
        decoder.close()
      }
    }, urlPath)
    if (!result.supported) {
      log('  note: ImageDecoder is not available in this Chromium; skipped independent GIF decode check')
      return
    }
    if (result.width !== expected.width || result.height !== expected.height) {
      throw new Error(`independent GIF decode size mismatch: ${result.width}x${result.height}`)
    }
    if (result.frameCount !== expected.frames) {
      log(`  note: ImageDecoder reports ${result.frameCount} frames, encoder reported ${expected.frames}`)
    }
    log(`  independent decode: ${result.width}x${result.height}, ${result.frameCount} frames`)
  } finally {
    await context.close()
  }
}

// ---------------------------------------------------------------- main

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return
  }
  if (existsSync(path.join(repoRoot, 'package.json'))) {
    const pkg = JSON.parse(await readFile(path.join(repoRoot, 'package.json'), 'utf8'))
    if (!pkg.name) throw new Error('repository package.json has no name')
  }
  const info = await readDemo()
  const keys = await computeCacheKeys(info)
  log(`Demo book: ${info.bookTitle} — chapter ${info.chapterNo} "${info.chapterTitle}"`)
  log(`Lookup: ${info.lookupWord} | level ${info.level} | ratio ${info.ratio} | mixed ${info.mixedDirection}`)

  await mkdir(mediaDir, { recursive: true })
  await mkdir(tmpRoot, { recursive: true })
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  const workDir = path.join(tmpRoot, `record-${stamp}-${process.pid}`)
  const tempLibrary = path.join(workDir, 'library')
  await cp(librarySource, tempLibrary, { recursive: true })
  if (path.resolve(tempLibrary) === path.resolve(librarySource)) {
    throw new Error('refusing to mount the baseline library directly')
  }
  log(`Library mounted as a temporary copy under demo/.tmp (${path.relative(repoRoot, tempLibrary)})`)

  const fake = createFakeDsh()
  const staticMap = {
    '/': path.join(demoDir, 'page', 'index.html'),
    '/page/demo.js': path.join(demoDir, 'page', 'demo.js'),
    '/page/demo.css': path.join(demoDir, 'page', 'demo.css'),
    '/vendor/react.development.js': path.join(demoDir, 'vendor', 'react.development.js'),
    '/vendor/react-dom.development.js': path.join(demoDir, 'vendor', 'react-dom.development.js'),
    '/client.js': path.join(repoRoot, 'client.js'),
    '/demo.json': demoConfigPath,
  }
  const learningRequests = []
  let bridge = null
  let browser = null
  let exitCode = 0
  let warmStreamTotal = 0
  try {
    const { routes } = await loadHostPlugin(
      pathToFileURL(path.join(repoRoot, 'index.js')).href,
      tempLibrary,
      {},
      { services: fake.services, root: path.join(repoRoot, 'readkit') },
    )
    bridge = await startBridge(routes, {
      staticMap,
      learningObserver: (method, target) => {
        learningRequests.push({ method, action: target.searchParams.get('action'), lang: target.searchParams.get('lang') })
      },
    })
    const client = createHttpClient(bridge.origin)

    if (options.warmCache) {
      // --warm-cache means "regenerate from scratch": clear only the temporary
      // copy's .readkit so the fake LLM output is rebuilt deterministically.
      await rm(path.join(tempLibrary, '.readkit'), { recursive: true, force: true })
      log('--warm-cache: cleared the temporary copy\'s .readkit before regenerating.')
    }
    const beforeStatus = await cacheStatus(tempLibrary, keys)
    const needWarm = options.warmCache || beforeStatus.missing.length > 0
    const baselineBefore = {
      cache: await hashIfExists(path.join(librarySource, '.readkit', 'learning-cache.json')),
      learning: await hashIfExists(path.join(librarySource, '.readkit', 'learning.json')),
    }
    if (needWarm) {
      if (beforeStatus.missing.length > 0) {
        log(options.warmCache ? 'Temporary cache was cleared; generating:' : 'Baseline cache is missing or stale:')
        for (const item of beforeStatus.missing) log(`  - ${item}`)
      }
      fake.state.forbidStream = false
      const streamsBeforeWarm = fake.state.streamCalls
      await warmCaches(client, info)
      const warmStreams = fake.state.streamCalls - streamsBeforeWarm
      warmStreamTotal = fake.state.streamCalls
      log(`Warm-up finished: ${warmStreams} deterministic fake-LLM stream call(s), 0 real model calls.`)
      if (options.warmCache) {
        const result = await cacheStatus(tempLibrary, keys)
        if (result.missing.length) {
          throw new Error(`cache warm-up did not produce all required entries: ${result.missing.join('; ')}`)
        }
        const target = path.join(librarySource, '.readkit')
        await mkdir(target, { recursive: true })
        await cp(path.join(tempLibrary, '.readkit'), target, { recursive: true, force: true })
        log('Persisted warmed caches to demo/library/.readkit (learning-cache.json + learning.json).')
      }
    }
    fake.state.forbidStream = true
    const afterWarmStatus = await cacheStatus(tempLibrary, keys)
    if (afterWarmStatus.missing.length) {
      throw new Error(
        `required demo cache entries are still missing after warm-up: ${afterWarmStatus.missing.join('; ')}\n`
        + 'Run `node demo/record-demo.mjs --warm-cache` and check that the demo book is valid.',
      )
    }
    await verifyCacheHits(client, info, fake.state)

    const playwright = await importPlaywright(options.playwright)
    const chromium = playwright.chromium || playwright.default?.chromium
    if (!chromium) throw new Error('the loaded Playwright module has no chromium export')
    try {
      browser = await chromium.launch({
        headless: true,
        args: ['--force-color-profile=srgb', '--hide-scrollbars'],
      })
    } catch (error) {
      throw new Error(
        `could not launch headless Chromium: ${error?.message ?? error}\n`
        + '  Install the browser binary with: npx playwright install chromium',
      )
    }

    const summaries = []
    for (const locale of options.locales) {
      const evidenceDir = options.evidenceDir
        ? path.resolve(options.evidenceDir)
        : null
      const { frames, endAt } = await recordLocale({
        browser,
        origin: bridge.origin,
        locale,
        info,
        fakeState: fake.state,
        evidenceDir,
      })
      const kept = dedupeFrames(frames, endAt)
      if (kept.length < 2) throw new Error(`the ${locale} recording produced only one distinct frame`)
      log(`  captured ${frames.length} frames, ${kept.length} distinct; encoding GIF...`)
      const encoded = encodeGifFromPngs(kept.map((item) => ({ png: item.png, delay: item.delay })), decodePng)
      if (encoded.bytes.length > MAX_GIF_BYTES) {
        throw new Error(`the ${locale} GIF is ${encoded.bytes.length} bytes, above GitHub Camo's 5 MiB limit; `
          + 'lower CAPTURE_GAP_MS or reduce the palette')
      }
      const outputPath = path.join(mediaDir, `readkit-demo.${locale}.gif`)
      const posterPath = path.join(mediaDir, `readkit-demo.${locale}.png`)
      await writeFile(outputPath, encoded.bytes)
      await writeFile(posterPath, kept[0].png)
      const inspected = inspectGif(encoded.bytes)
      if (inspected.width !== encoded.width || inspected.height !== encoded.height) {
        throw new Error('encoded GIF size does not match the captured viewport')
      }
      if (inspected.frames !== encoded.frameCount) {
        throw new Error(`GIF frame count mismatch: encoder ${encoded.frameCount}, parser ${inspected.frames}`)
      }
      if (inspected.durationMs !== encoded.durationMs) {
        throw new Error(`GIF duration mismatch: encoder ${encoded.durationMs}, parser ${inspected.durationMs}`)
      }
      log(`  wrote ${path.relative(repoRoot, outputPath)} (${(encoded.bytes.length / 1024 / 1024).toFixed(2)} MB)`)
      log(`  ${encoded.width}x${encoded.height}, ${encoded.frameCount} frames, ${(encoded.durationMs / 1000).toFixed(1)} s, `
        + `palette ${encoded.paletteSize}, poster ${path.relative(repoRoot, posterPath)}`)
      summaries.push({ locale, ...encoded, inspected, outputPath })
    }

    if (options.locales.length > 0) {
      for (const summary of summaries) {
        staticMap[`/media/readkit-demo.${summary.locale}.gif`] = summary.outputPath
      }
      for (const summary of summaries) {
        log(`Verifying ${summary.locale} GIF with Chromium's independent decoder...`)
        await verifyGifWithBrowser(browser, bridge.origin, `/media/readkit-demo.${summary.locale}.gif`, summary.inspected)
      }
    }

    const actions = learningRequests.reduce((map, item) => {
      const key = `${item.method} ${item.action ?? 'unknown'}`
      map[key] = (map[key] ?? 0) + 1
      return map
    }, {})
    log(`Learning API requests observed: ${JSON.stringify(actions)}`)
    log(`Fake LLM stream calls: ${warmStreamTotal} during warm-up, `
      + `${fake.state.streamCalls - warmStreamTotal} during cache checks + recording (expected 0)`)
    log(`Fake TTS synthesis calls: ${fake.state.synthesizeCalls}`)
    if (!options.warmCache) {
      const baselineAfter = {
        cache: await hashIfExists(path.join(librarySource, '.readkit', 'learning-cache.json')),
        learning: await hashIfExists(path.join(librarySource, '.readkit', 'learning.json')),
      }
      if (baselineBefore.cache !== baselineAfter.cache || baselineBefore.learning !== baselineAfter.learning) {
        throw new Error('the baseline demo/library/.readkit cache changed during a non-warm run')
      }
      log('Baseline demo/library/.readkit cache unchanged (only the temporary copy was used).')
    }
    log('Done.')
  } catch (error) {
    exitCode = 1
    process.exitCode = 1
    process.stderr.write(`\nreadkit demo recording failed: ${error?.message ?? error}\n`)
    if (error?.stack && process.env.DEMO_DEBUG) process.stderr.write(`${error.stack}\n`)
  } finally {
    if (browser) await browser.close().catch(() => {})
    if (bridge) await bridge.close().catch(() => {})
    if (!options.keepTemp) {
      await rm(workDir, { recursive: true, force: true }).catch(() => {})
    } else {
      log(`Kept temporary work directory: ${path.relative(repoRoot, workDir)}`)
    }
  }
  if (exitCode !== 0) process.exitCode = 1
}

main().catch((error) => {
  process.stderr.write(`\nreadkit demo recording failed: ${error?.message ?? error}\n`)
  process.exitCode = 1
})
