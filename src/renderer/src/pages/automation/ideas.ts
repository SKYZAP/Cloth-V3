export interface Idea {
  id: 'files' | 'page' | 'tests' | 'knowledge'
  title: string
  sub: string
  text: string
}

export const IDEAS: Idea[] = [
  { id: 'files', title: 'Summarise new files', sub: 'Every evening, from one folder', text: 'Every day at 18:00, read the files added to my folder today and write me a short summary. Say nothing when there are none.' },
  { id: 'page', title: 'Watch a web page', sub: 'Tell me only when it changes', text: 'Every hour, check this web page and tell me only when it changes: https://' },
  { id: 'tests', title: 'Run tests each morning', sub: 'Explain what broke', text: 'Every weekday at 8:30, run the tests in my project folder and explain what broke. Don’t change files.' },
  { id: 'knowledge', title: 'Keep a knowledge collection fresh', sub: 'Every Monday, add what changed', text: 'Every Monday at 9:00, check the changelog I follow and add anything new to my knowledge collection.' }
]
