// oxlint-disable import/no-default-export -- vite reads the default export
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { basalt } from 'basalt-ui/vite'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

const mail = fileURLToPath(new URL('../../packages/basalt-ui-mail/src', import.meta.url))

// dist/commit.txt names the commit a deploy was built from: `make version` and `make verify` read it.
const commitFile = (): Plugin => ({
  name: 'mail-commit-file',
  apply: 'build',
  generateBundle() {
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' })
    this.emitFile({ type: 'asset', fileName: 'commit.txt', source: commit })
  },
})

export default defineConfig({
  resolve: {
    // The package's sources, so the demo shows the tree as it is and needs no package build.
    alias: [
      { find: 'basalt-ui-mail/styles.css', replacement: `${mail}/react/styles.css` },
      { find: /^basalt-ui-mail\/(\w+)$/, replacement: `${mail}/$1/index.ts` },
    ],
  },
  plugins: [react(), tailwindcss(), basalt(), commitFile()],
})
