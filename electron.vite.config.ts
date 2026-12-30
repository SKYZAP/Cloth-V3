import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { shimFirstPlugin } from './scripts/esm-shim.mjs'

const alias = { '@shared': resolve('src/shared') }

function rendererChunks(id: string): string | undefined {
  if (!id.includes('node_modules')) return undefined
  if (id.includes('react-dom') || id.includes('/react/') || id.includes('\\react\\') || id.includes('scheduler')) return 'vendor-react'
  if (id.includes('/motion') || id.includes('\\motion') || id.includes('framer-motion')) return 'vendor-motion'
  if (id.includes('@codemirror') || id.includes('@lezer') || id.includes('@uiw/react-codemirror')) return 'vendor-codemirror'
  if (id.includes('@xterm')) return 'vendor-xterm'
  if (id.includes('react-markdown') || id.includes('remark-') || id.includes('mdast-') || id.includes('hast-') || id.includes('micromark') || id.includes('unist-')) return 'vendor-markdown'
  if (id.includes('@phosphor-icons') || id.includes('lucide-react')) return 'vendor-icons'
  return undefined
}

export default defineConfig(({ command }) => {
  const prod = command === 'build'
  return {
    main: {
      resolve: { alias },
      // electron-vite adds its require shim after the last text that looks like an import, even inside a page template
      // such as the 3D viewer's, which breaks that page.
      plugins: [shimFirstPlugin()],
      build: {
        minify: prod ? 'esbuild' : false,
        // Bundled rather than loaded from node_modules: Cloth uses its file tools and token counting, and its entry
        // file loads the whole coding agent (about a second at startup).
        externalizeDeps: { exclude: ['@earendil-works/pi-coding-agent'] },
        rollupOptions: {
          input: { index: resolve('src/main/index.ts') },
          // Native/WASM libraries that read .wasm files beside themselves stay in node_modules.
          external: ['@silvia-odwyer/photon-node', 'sculta-3d']
        }
      }
    },
    preload: {
      resolve: { alias },
      build: {
        minify: prod ? 'esbuild' : false,
        rollupOptions: {
          input: { index: resolve('src/preload/index.ts') },
          // Sandboxed preloads must be CommonJS.
          output: { format: 'cjs', entryFileNames: '[name].cjs' }
        }
      }
    },
    renderer: {
      root: resolve('src/renderer'),
      resolve: { alias: { ...alias, '@': resolve('src/renderer/src') } },
      plugins: [react(), tailwindcss()],
      build: {
        minify: prod ? 'esbuild' : false,
        cssMinify: prod,
        rollupOptions: {
          input: { index: resolve('src/renderer/index.html') },
          output: { manualChunks: rendererChunks }
        }
      }
    }
  }
})
