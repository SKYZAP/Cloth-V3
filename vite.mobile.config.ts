import { resolve as res } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const here = fileURLToPath(new URL('.', import.meta.url))
const resolve = (p: string) => res(here, p)

/** The Android app's web bundle: the desktop renderer with the remote bridge in place of Electron IPC. */
export default defineConfig({
  root: resolve('src/renderer'),
  base: './',
  resolve: { alias: { '@shared': resolve('src/shared'), '@': resolve('src/renderer/src') } },
  plugins: [
    react(),
    tailwindcss(),
    // Capacitor loads index.html; the phone entry is mobile.html so it can sit beside the desktop one.
    { name: 'cloth-mobile-index', enforce: 'post', generateBundle(_, bundle) {
      const html = bundle['mobile.html']
      if (html) html.fileName = 'index.html'
    } }
  ],
  server: { port: 5190, host: true },
  build: {
    outDir: resolve('out/mobile'),
    emptyOutDir: true,
    rollupOptions: {
      input: { index: resolve('src/renderer/mobile.html') },
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('react-dom') || id.includes('/react/') || id.includes('\\react\\') || id.includes('scheduler')) return 'vendor-react'
          if (id.includes('/motion') || id.includes('\\motion') || id.includes('framer-motion')) return 'vendor-motion'
          if (id.includes('@codemirror') || id.includes('@lezer') || id.includes('@uiw/react-codemirror')) return 'vendor-codemirror'
          if (id.includes('@xterm')) return 'vendor-xterm'
          if (id.includes('react-markdown') || id.includes('remark-') || id.includes('mdast-') || id.includes('hast-') || id.includes('micromark') || id.includes('unist-')) return 'vendor-markdown'
          if (id.includes('@phosphor-icons') || id.includes('lucide-react')) return 'vendor-icons'
          return undefined
        }
      }
    }
  }
})
