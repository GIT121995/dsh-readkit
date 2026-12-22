/**
 * Deterministic, offline fake DSH services for the readkit demo recorder.
 *
 * The demo never calls a real model or a real TTS provider. This module only
 * implements the small optional-service surface readkit reads through
 * `ctx.get(name)`:
 *   - llm: stream(options) yielding text deltas
 *   - agentDefaultModel: currentSelection()
 *   - textToSpeech: snapshot() / resolve() / synthesize()
 *
 * The fake is content-aware for the bundled demo book ("The Clockkeeper's
 * Dusk") so that the pre-generated learning cache contains useful glosses and
 * mixed-language rewrites. It always produces schema-valid output with the
 * marker rules enforced by learning.js, so the real Host validates and caches
 * it exactly like real model output.
 *
 * `state.streamCalls` counts every LLM stream attempt. The recorder resets the
 * counter after cache warm-up and fails if any recorded interaction calls
 * `llm.stream`, proving that the recorded lookups/generations hit the cache.
 */

const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// ---------------------------------------------------------------- lookup data

const PENDULUM = {
  zh: {
    word: 'pendulum',
    phonetic: '/ˈpendjələm/',
    pos: 'n.',
    meaning_zh: '钟摆；摆锤',
    example_en: "The clock's old pendulum swung slower every year.",
    example_zh: '那只老钟的钟摆一年比一年摆得慢。',
    mnemonic: 'pendulum：钟摆一摆一摆，时间慢慢来。',
  },
  en: {
    word: 'pendulum',
    phonetic: '/ˈpendjələm/',
    pos: 'noun',
    meaning_zh: 'a weight hung from a fixed point that swings back and forth, especially the swinging part of a clock',
    example_en: "The clock's old pendulum swung slower every year.",
    example_zh: "The clock's old pendulum swung slower every year.",
    mnemonic: 'A pendulum swings to and fro; that is how a clock keeps time.',
  },
}

const WORD_HINTS_ZH = {
  pendulum: '钟摆',
  hairspring: '游丝',
  mending: '修理',
  screwdrivers: '螺丝刀',
  gears: '齿轮',
  apprentice: '学徒',
  'clock face': '钟面',
  motionless: '静止',
  midair: '半空',
  'inch by inch': '一寸寸',
  stalled: '停摆的',
  spring: '发条',
  stroke: '钟声',
  rooftops: '屋顶',
  'wound up': '上弦',
  'leather case': '皮箱',
  'stone steps': '石阶',
  'clock tower': '钟楼',
  'pocket watch': '怀表',
  dusk: '黄昏',
  'street lamps': '街灯',
  'settle on': '落在',
  'as a matter of course': '照例',
}

const WORD_HINTS_EN = {
  pendulum: 'swinging weight',
  hairspring: 'fine spring',
  mending: 'repairing',
  screwdrivers: 'screw tools',
  gears: 'cogwheels',
  apprentice: 'trainee',
  'clock face': 'dial',
  motionless: 'still',
  midair: 'in the air',
  'inch by inch': 'bit by bit',
  stalled: 'stopped',
  spring: 'clock spring',
  stroke: 'bell strike',
  rooftops: 'housetops',
  'wound up': 'tightened',
  'leather case': 'tool case',
  'stone steps': 'stairway',
  'clock tower': 'bell tower',
  'pocket watch': 'small watch',
  dusk: 'twilight',
  'street lamps': 'lamps',
  'settle on': 'rest on',
  'as a matter of course': 'as usual',
}

// mixed zh-en: Chinese base, replace Chinese term with English -> [[English|Chinese]]
const MIXED_ZH_EN = {
  钟表: 'clocks',
  游丝: 'hairspring',
  小镇: 'town',
  半拍: 'half a beat',
  照例: 'as usual',
  皮箱: 'leather case',
  石阶: 'stone steps',
  钟楼: 'clock tower',
  螺丝刀: 'screwdrivers',
  齿轮: 'gears',
  徒弟: 'apprentice',
  钟面: 'clock face',
  草图: 'sketch',
  怀表: 'pocket watch',
  黄昏: 'dusk',
  夜里: 'at night',
  赶路: 'traveling',
  账: 'accounts',
  页: 'page',
  钟摆: 'pendulum',
  半空: 'midair',
  师徒俩: 'master and apprentice',
  发条: 'spring',
  原位: 'place',
  街灯: 'street lamps',
  拍子: 'beat',
  钟声: 'bell strokes',
  指针: 'hands',
  分界: 'border',
  屋顶: 'rooftops',
  窗: 'windows',
  上弦: 'wound up',
  楼梯口: 'the stairs',
}

// mixed en-zh: English base, replace English term with Chinese -> [[Chinese|English]]
const MIXED_EN_ZH = {
  pendulum: '钟摆',
  mending: '修理',
  hairspring: '游丝',
  screwdrivers: '螺丝刀',
  gears: '齿轮',
  apprentice: '学徒',
  'clock face': '钟面',
  motionless: '一动不动',
  midair: '半空',
  'inch by inch': '一寸一寸地',
  stalled: '停摆的',
  spring: '发条',
  stroke: '钟声',
  rooftops: '屋顶',
  'wound up': '上弦',
  'leather case': '皮箱',
  'stone steps': '石阶',
  'clock tower': '钟楼',
  'pocket watch': '怀表',
  dusk: '黄昏',
  night: '夜晚',
  town: '小镇',
  quiet: '安静',
  'street lamps': '街灯',
  'settle on': '落在',
  window: '窗',
  bell: '钟声',
}

// ---------------------------------------------------------------- prompts

/** en prompts ask for English output; zh prompts ask for Chinese output. */
function isEnglishPrompt(system) {
  return system.includes('English-speaking learners')
    || system.includes('must be written in English')
    || system.includes('English gloss')
}

function userTextOf(options) {
  const message = options?.messages?.[0]
  if (!message) return ''
  if (typeof message.content === 'string') return message.content
  if (Array.isArray(message.content)) {
    return message.content
      .filter((part) => part?.type === 'text')
      .map((part) => part.text)
      .join('')
  }
  return ''
}

function parseArrayLoose(text) {
  try {
    const direct = JSON.parse(text)
    if (Array.isArray(direct)) return direct
  } catch {
    // try extracting a JSON array from surrounding prose
  }
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1))
      if (Array.isArray(parsed)) return parsed
    } catch {
      // fall through
    }
  }
  return null
}

// ---------------------------------------------------------------- rewrites

/**
 * Wrap up to `limit` whole-word / exact matches with [[visible|hint]].
 * Only text inside the marker changes; everything else is byte-identical, so
 * learning.js validation (`stripped === base`) always passes.
 */
function annotateText(text, hints, limit) {
  const candidates = []
  for (const [term, hint] of Object.entries(hints)) {
    const re = new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i')
    const match = re.exec(text)
    if (!match) continue
    candidates.push({
      start: match.index,
      end: match.index + match[0].length,
      visible: match[0],
      hint,
    })
  }
  candidates.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start))
  const chosen = []
  for (const candidate of candidates) {
    if (chosen.length >= limit) break
    // Keep at least one untouched character between markers so the output
    // reads naturally in both directions and never creates runs of markers.
    if (chosen.length && candidate.start <= chosen[chosen.length - 1].end) continue
    chosen.push(candidate)
  }
  let out = ''
  let last = 0
  for (const item of chosen) {
    out += text.slice(last, item.start) + `[[${item.visible}|${item.hint}]]`
    last = item.end
  }
  return out + text.slice(last)
}

/** Replace Chinese content terms with [[English|Chinese]]. */
function mixedZhEnText(text, limit) {
  const candidates = []
  for (const [term, english] of Object.entries(MIXED_ZH_EN)) {
    const index = text.indexOf(term)
    if (index < 0) continue
    candidates.push({ start: index, end: index + term.length, term, english })
  }
  candidates.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start))
  const chosen = []
  for (const candidate of candidates) {
    if (chosen.length >= limit) break
    if (chosen.length && candidate.start <= chosen[chosen.length - 1].end) continue
    chosen.push(candidate)
  }
  let out = ''
  let last = 0
  for (const item of chosen) {
    out += text.slice(last, item.start) + `[[${item.english}|${item.term}]]`
    last = item.end
  }
  return out + text.slice(last)
}

/** Replace English content words/phrases with [[Chinese|English]]. */
function mixedEnZhText(text, limit) {
  const candidates = []
  for (const [term, chinese] of Object.entries(MIXED_EN_ZH)) {
    const re = new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i')
    const match = re.exec(text)
    if (!match) continue
    candidates.push({
      start: match.index,
      end: match.index + match[0].length,
      visible: match[0],
      chinese,
    })
  }
  candidates.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start))
  const chosen = []
  for (const candidate of candidates) {
    if (chosen.length >= limit) break
    if (chosen.length && candidate.start <= chosen[chosen.length - 1].end) continue
    chosen.push(candidate)
  }
  let out = ''
  let last = 0
  for (const item of chosen) {
    out += text.slice(last, item.start) + `[[${item.chinese}|${item.visible}]]`
    last = item.end
  }
  return out + text.slice(last)
}

// ---------------------------------------------------------------- fake DSH

export function createFakeDsh() {
  const state = {
    // LLM availability / selection
    provideLlm: true,
    provideDefaultModel: true,
    selection: { provider: 'demo', model: 'deterministic-demo' },
    provideTts: true,
    ttsReady: true,
    // Observability
    streamCalls: 0,
    calls: [],
    synthesizeCalls: 0,
    snapshotCalls: 0,
    resolveCalls: 0,
    // Set to true during recording: any LLM call is a bug.
    forbidStream: false,
  }

  const tts = {
    snapshot() {
      state.snapshotCalls += 1
      return {
        selected: 'demo',
        providers: [{
          id: 'demo',
          name: 'Demo voice',
          location: 'host-local',
          audio: { encoding: 'pcm-s16le', sampleRate: 8000 },
          maxCharacters: 1000,
          voices: ['en-demo'],
          voice: 'en-demo',
          availability: { phase: state.ttsReady ? 'ready' : 'unavailable' },
        }],
      }
    },
    resolve(req) {
      state.resolveCalls += 1
      return { ...req, provider: 'demo' }
    },
    async *synthesize(spec, signal) {
      state.synthesizeCalls += 1
      if (signal?.aborted) throw new Error('aborted')
      // A short, silent 16-bit PCM frame; enough for a valid WAV response.
      yield Uint8Array.from([0, 0, 0, 0])
    },
  }

  const llm = {
    async resolveModelInfo(provider, model) {
      return {
        provider,
        model,
        reasoning: { efforts: [{ id: 'off', name: 'off' }] },
      }
    },
    async *stream(options) {
      state.streamCalls += 1
      const system = String(options?.system ?? '')
      const user = userTextOf(options)
      let kind = 'unknown'
      if (system.includes('English vocabulary flashcards') || system.includes('English-speaking learners')) {
        kind = 'lookup'
      } else if (system.includes('graded English reading')) {
        kind = 'annotate'
      } else if (system.includes('mixed Chinese-English')
        || system.includes('mixed English-Chinese')
        || system.includes('[[Chinese|original English]]')) {
        kind = 'mixed'
      }
      const english = isEnglishPrompt(system)
      const direction = kind === 'mixed'
        ? ((system.includes('mixed English-Chinese') || system.includes('[[Chinese|original English]]'))
            ? 'en-zh'
            : 'zh-en')
        : null
      state.calls.push({
        kind,
        lang: kind === 'mixed' ? 'zh' : (english ? 'en' : 'zh'),
        direction,
        system,
        user,
      })
      if (state.forbidStream) {
        throw new Error(`deterministic demo LLM was called during recording (kind=${kind}${direction ? `, direction=${direction}` : ''}); the interaction should have hit the pre-generated cache`)
      }

      if (kind === 'lookup') {
        const word = /Word:[ \t]*([^\n]+)/.exec(user)?.[1]?.trim() ?? ''
        const key = word.toLowerCase()
        const table = key === 'pendulum'
          ? PENDULUM
          : {
              zh: {
                word,
                phonetic: `/ˈdemo/`,
                pos: 'n.',
                meaning_zh: `${word}：演示词条`,
                example_en: `The demo book mentions ${word}.`,
                example_zh: `演示书里提到了 ${word}。`,
                mnemonic: '离线演示词条。',
              },
              en: {
                word,
                phonetic: `/ˈdemo/`,
                pos: 'noun',
                meaning_zh: `a demo entry for "${word}"`,
                example_en: `The demo book mentions ${word}.`,
                example_zh: `The demo book mentions ${word}.`,
                mnemonic: 'A demo entry produced offline.',
              },
            }
        const payload = JSON.stringify(english ? table.en : table.zh)
        const middle = Math.max(1, Math.floor(payload.length / 2))
        yield { type: 'text-delta', index: 0, text: payload.slice(0, middle) }
        yield { type: 'text-delta', index: 0, text: payload.slice(middle) }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }

      if (kind === 'annotate' || kind === 'mixed') {
        const items = parseArrayLoose(user)
        if (!items) {
          yield { type: 'text-delta', index: 0, text: 'not json' }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        const results = items.map((item) => {
          const text = String(item?.text ?? '')
          let rewritten
          if (kind === 'annotate') {
            rewritten = annotateText(text, english ? WORD_HINTS_EN : WORD_HINTS_ZH, 3)
          } else if (direction === 'en-zh') {
            rewritten = mixedEnZhText(text, 3)
          } else {
            rewritten = mixedZhEnText(text, 4)
          }
          return { id: item?.id, text: rewritten }
        })
        const payload = JSON.stringify({ results })
        yield { type: 'text-delta', index: 0, text: payload }
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }

      yield { type: 'text-delta', index: 0, text: 'unknown system prompt' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }

  const services = {
    get(name) {
      if (name === 'llm') return state.provideLlm ? llm : undefined
      if (name === 'agentDefaultModel') {
        return state.provideDefaultModel
          ? { currentSelection: () => state.selection }
          : undefined
      }
      if (name === 'textToSpeech') return state.provideTts ? tts : undefined
      return undefined
    },
  }

  return { state, services, llm, tts }
}
