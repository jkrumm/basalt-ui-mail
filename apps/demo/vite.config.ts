// oxlint-disable import/no-default-export -- vite reads the default export
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { basalt } from 'basalt-ui/vite'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const mail = fileURLToPath(new URL('../../packages/basalt-ui-mail/src', import.meta.url))

export default defineConfig({
  resolve: {
    // The package's sources, so the demo shows the tree as it is and needs no package build.
    alias: [
      { find: 'basalt-ui-mail/styles.css', replacement: `${mail}/react/styles.css` },
      { find: /^basalt-ui-mail\/(\w+)$/, replacement: `${mail}/$1/index.ts` },
    ],
  },
  plugins: [react(), tailwindcss(), basalt()],
})
