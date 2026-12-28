// The published host consists entirely of strict TS outputs.
// Keep public names and probe boundaries for tracing. The client has its own build.
import { readFileSync } from 'node:fs'
import { minify } from 'terser'
import { compile, emit } from './compile.mjs'

const files = compile('tsconfig.json')
const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const packaged = manifest.files.filter(file => file.endsWith('.js') && file !== 'client.js')
for (const file of packaged) {
  if (!files.has(file)) throw Error('No TypeScript output for ' + file)
}
for (const file of files.keys()) {
  if (!packaged.includes(file)) throw Error('Unpackaged host output: ' + file)
}

for (const name of [
  'index', 'learning', 'book-tools', 'documents', 'text-parser', 'text-import', 'removal',
  'python', 'storage', 'book-import', 'scans',
  'illustrator', 'studio', 'library-index', 'editions', 'publication', 'studio-llm',
  'retell', 'bookmarks', 'reading', 'document-zip', 'model-tasks',
]) {
  const file = name + '.js'
  const { code } = await minify(files.get(file), {
    module: true, ecma: 2022, compress: false, keep_classnames: true,
    keep_fnames: !['learning', 'illustrator', 'studio', 'editions', 'documents', 'studio-llm'].includes(name),
    format: { max_line_len: 500, preamble: '// Generated from src/' + name + '.ts by npm run build' },
  })
  if (!code) throw Error('Empty output for ' + file)
  files.set(file, code + '\n')
}
for (const [file, output] of files) emit(file, output)
