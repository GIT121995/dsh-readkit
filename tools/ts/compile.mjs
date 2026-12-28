// Keep both builds in memory until strict type checking succeeds. The check
// path must never repair a stale runtime file before comparing its contents.
import { readFileSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'
import ts from 'typescript'

const format = {
  getCanonicalFileName: file => file,
  getCurrentDirectory: ts.sys.getCurrentDirectory,
  getNewLine: () => '\n',
}

export function compile(project) {
  const config = ts.getParsedCommandLineOfConfigFile(project, {}, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic(d) { throw Error(ts.formatDiagnostic(d, format)) },
  })
  if (!config.options.strict) throw Error('Strict mode required in ' + project)
  const program = ts.createProgram(config.fileNames, config.options)
  const errors = [...config.errors, ...ts.getPreEmitDiagnostics(program)]
  if (errors.length) throw Error(ts.formatDiagnostics(errors, format))
  const files = new Map()
  const result = program.emit(undefined, (file, output) => {
    const name = relative(process.cwd(), file).replaceAll('\\', '/')
    // Template literal source can retain CRLF even with newLine set to LF.
    files.set(name, output.replaceAll('\r\n', '\n'))
  })
  if (result.emitSkipped || !files.size) throw Error('Build failed for ' + project)
  return files
}

export function emit(file, output) {
  if (!process.argv.includes('--check')) return writeFileSync(file, output)
  if (readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== output) {
    throw Error('Stale ' + file + '. Run npm run build.')
  }
}
