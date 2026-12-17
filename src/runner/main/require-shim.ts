import { createRequire } from 'node:module'

const g = globalThis as { require?: NodeJS.Require }
g.require ??= createRequire(import.meta.url)
