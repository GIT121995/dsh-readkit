// DSH loads one script via __ModuleLoader__. Emit the browser helpers into
// the existing factory so no extra module URL or runtime loader is needed.
import { readFileSync } from 'node:fs'
import { minify } from 'terser'
import { compile, emit } from './compile.mjs'

const compiled = compile('ui/tsconfig.json').get('client.reader.js')
if (!compiled) throw Error('Missing reader output')
const source = readFileSync('ui/client.js', 'utf8').replaceAll('\r\n', '\n')
const parts = source.split('    // INSERT READER HERE\n')
if (parts.length !== 2) throw Error('Invalid reader marker')
const script = parts[0] + compiled.replace(/^"use strict";\n/, '') + parts[1]
// Keep component and hook names for React traces. Do not rewrite properties or control flow.
const { code } = await minify(script, {
  ecma: 2022, compress: false, keep_fnames: /^(?:[A-Z]|use[A-Z])/, keep_classnames: true,
  format: { max_line_len: 500, preamble: '// Generated from ui/client.js and ui/*.ts by npm run build' },
})
if (!code) throw Error('Empty reader output')
emit('client.js', code + '\n')
