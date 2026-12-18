import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Collection } from '@shared/types'
import type { Ctx } from '../core/context'
import type { SettingsService } from '../core/settings'
import type { RagService } from './rag'

export const EXAMPLES_COLLECTION = 'Cloth examples'

export class ExamplesService {
  constructor(
    private ctx: Ctx,
    private rag: RagService,
    private settings: SettingsService
  ) {}

  files(): string[] {
    if (!existsSync(this.ctx.examplesDir)) return []
    return readdirSync(this.ctx.examplesDir)
      .filter((f) => /\.(md|txt)$/i.test(f))
      .map((f) => join(this.ctx.examplesDir, f))
  }

  private bundleHash(files: string[]): string {
    const h = createHash('sha1')
    for (const f of [...files].sort()) h.update(basename(f)).update('\0').update(readFileSync(f)).update('\0')
    return h.digest('hex')
  }

  async load(): Promise<Collection | null> {
    const files = this.files()
    if (!files.length) return null
    const col =
      this.rag.findCollection(EXAMPLES_COLLECTION) ??
      this.rag.createCollection({
        name: EXAMPLES_COLLECTION,
        description: 'Bundled sample docs: the Cloth user guide plus Git, HTTP/REST, regex, cron and SQL references'
      })
    await this.rag.ingestPaths(col.id, files)
    this.settings.update({ examplesLoaded: true, examplesHash: this.bundleHash(files) })
    return this.rag.getCollection(col.id)
  }

  async seedIfNeeded(): Promise<void> {
    if (this.settings.get().examplesLoaded) {
      const files = this.files()
      if (!files.length || !this.rag.findCollection(EXAMPLES_COLLECTION) || this.bundleHash(files) === this.settings.get().examplesHash) return
      try {
        await this.load()
      } catch (err) {
        this.ctx.log('examples', 'refreshing failed', err)
      }
      return
    }
    try {
      await this.load()
    } catch (err) {
      this.ctx.log('examples', 'seeding failed', err)
    }
  }
}
