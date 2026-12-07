import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const alias = { '@shared': resolve('src/shared') }

export default defineConfig(({ command }) => {
  const prod = command === 'build'
  return {
    main: {
      resolve: { alias },
      build: {
        minify: prod ? 'esbuild' : false,
        // Bundled rather than loaded from node_modules: Cloth uses its file tools and token counting, and its entry
        // file loads the whole coding agent (about a second at startup).
        externalizeDeps: { exclude: ['@earendil-works/pi-coding-agent'] },
        rollupOptions: {
          input: { index: resolve('src/main/index.ts') },
          // Its image library reads a .wasm file from beside itself, so it stays in node_modules.
          external: ['@silvia-odwyer/photon-node']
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
        rollupOptions: { input: { index: resolve('src/renderer/index.html') } }
      }
    }
  }
})
