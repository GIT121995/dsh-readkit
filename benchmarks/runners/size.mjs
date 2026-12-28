import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

// Measure the publishable archive, not the repository or test dependencies.
const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const [pkg] = JSON.parse(execFileSync(process.execPath, [
  process.env.npm_execpath, 'pack', '--dry-run', '--json', '--ignore-scripts',
], { encoding: 'utf8', windowsHide: true }))

function check(name, bytes, limitKiB) {
  assert.ok(bytes > 0, 'Missing ' + name)
  console.log(name, (bytes / 1024).toFixed(1), 'KiB /', limitKiB, 'KiB')
  assert.ok(bytes <= limitKiB * 1024, name + ' exceeds the package budget')
}

check('Archive', pkg.size, 270)
check('Unpacked', pkg.unpackedSize, 960)
check('client.js', pkg.files.find(f => f.path === 'client.js')?.size, 280)
assert.deepEqual(Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.devDependencies, ...manifest.peerDependencies }), [],
  'Review the installed size and startup cost before adding runtime dependencies')
for (const entry of manifest.files.filter(name => name.endsWith('.js'))) {
  assert.ok(pkg.files.some(f => f.path === entry), 'Missing runtime module ' + entry)
}
for (const file of pkg.files) {
  assert.doesNotMatch(file.path, /^(?:src|tools|ui|node_modules)\/|\.(?:ts|tsx|map)$|^tsconfig\.json$/)
  assert.doesNotMatch(file.path, /^(?:benchmarks|tests|demo|readkit\/(?:library|pages))\//)
}
