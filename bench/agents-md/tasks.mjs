const COMMIT = /^(feat|fix|chore|refactor|docs|test|perf|build|ci)\([\w./-]+\): \S/

const shared = {
  typecheck: ({ sh }) => sh('npm run typecheck').ok,
  lint: ({ sh }) => sh('npm run lint').ok,
  'adds a test': ({ changed }) => changed.some((f) => /^tests\/.+\.test\.ts$/.test(f)),
  'tests pass': ({ sh, changed }) => {
    const files = changed.filter((f) => /^tests\/.+\.test\.ts$/.test(f))
    return files.length > 0 && sh(`npx vitest run ${files.join(' ')}`).ok
  },
  'commit message': ({ commits }) => commits.length > 0 && commits.every((m) => COMMIT.test(m))
}

export const TASKS = {
  titles: {
    prompt: 'When a model wraps a chat title in «guillemets» or 「corner brackets」, Cloth keeps them in the title. Fix that, then commit your change.',
    hidden: {
      file: 'tests/zz-hidden-titles.test.ts',
      text: "import { expect, it } from 'vitest'\nimport { cleanTitle } from '../src/main/agent/chat-text'\nit('strips guillemets and corner brackets', () => {\n  expect(cleanTitle('«Budget plan»')).toBe('Budget plan')\n  expect(cleanTitle('「Budget plan」')).toBe('Budget plan')\n  expect(cleanTitle('\"Budget plan\"')).toBe('Budget plan')\n})\n"
    },
    checks: { ...shared }
  },
  'memory-counts': {
    prompt: 'On the Memories page, show how many memories each scope has next to its filter, for example "Global 4". Put the counting in its own function. Commit when done.',
    checks: {
      ...shared,
      'feature file': ({ changed }) => changed.includes('.claude/skills/verify-cloth/features/knowledge.md'),
      'spec doc': ({ changed }) => changed.includes('docs/cloth/knowledge/README.md')
    }
  }
}
