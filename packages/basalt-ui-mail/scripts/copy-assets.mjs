import { copyFileSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const SRC = resolve(import.meta.dirname, '..', 'src')
const DIST = resolve(import.meta.dirname, '..', 'dist')

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

let n = 0
for (const f of walk(SRC)) {
  if (f.endsWith('.css')) {
    const dest = join(DIST, relative(SRC, f))
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(f, dest)
    n++
  }
}
console.log(`copy-assets: ${n} css files mirrored into dist`)
