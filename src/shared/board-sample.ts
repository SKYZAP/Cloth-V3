export type SampleColumn = 'todo' | 'working' | 'you' | 'done'

export interface SampleTicket {
  id: string
  title: string
  goal: string
  column: SampleColumn
  ask?: 'review' | 'answer'
  question?: string
  choices?: string[]
  answer?: string
  spec?: { criteria: string[]; diagram: string }
  edits?: { file: string; before: string; after: string }[]
  turnsAt?: number
}

export interface SampleBoard {
  tickets: SampleTicket[]
}

export interface SampleState {
  board: SampleBoard | null
  hasOwn: boolean
}

export type SampleAction = { type: 'start'; id: string } | { type: 'answer'; id: string; choice: string } | { type: 'approve'; id: string } | { type: 'sendBack'; id: string } | { type: 'add'; title: string; goal: string } | { type: 'delete'; id: string }

export const SAMPLE_WORK_MS = 6000
const FIRST_WORK_MS = 45_000

export function newSample(now: number): SampleBoard {
  return {
    tickets: [
      { id: 's1', title: 'Add a dark logo', goal: 'The logo is easy to see when the page is dark.', column: 'todo', edits: [{ file: 'header.css', before: 'filter: none;', after: 'filter: invert(1);' }] },
      { id: 's2', title: 'Explain the export error', goal: 'When an export fails, people read what went wrong and what to do next.', column: 'todo', edits: [{ file: 'export.ts', before: 'Export failed', after: 'The disk is full. Free some space, then export again.' }] },
      { id: 's3', title: 'Remember the last page', goal: 'The app opens on the page people left.', column: 'working', turnsAt: now + FIRST_WORK_MS, edits: [{ file: 'app.ts', before: "open('home')", after: "open(lastPage() ?? 'home')" }] },
      { id: 's4', title: 'Update the date picker', goal: 'The week starts on Monday.', column: 'you', ask: 'review', spec: { criteria: ['The first column of the calendar is Monday', 'A date picked before the change still shows the same day'], diagram: 'stateDiagram-v2\n  [*] --> Closed\n  Closed --> Open: the person clicks the date\n  Open --> Picked: the person picks a day\n  Open --> Closed: the person clicks away\n  Picked --> Closed: the date is saved' }, edits: [{ file: 'calendar.ts', before: 'firstDay = 0', after: 'firstDay = 1' }, { file: 'calendar.test.ts', before: "expect(days[0]).toBe('Sunday')", after: "expect(days[0]).toBe('Monday')" }] },
      { id: 's5', title: 'Shorten the welcome text', goal: 'The welcome fits on one line.', column: 'you', ask: 'answer', question: 'Which tone should it have?', choices: ['Friendly', 'Plain'], edits: [{ file: 'welcome.md', before: 'Welcome to the application. We are pleased to have you here.', after: 'Welcome. Pick up where you left off.' }] },
      { id: 's6', title: 'Fix the footer link', goal: 'The Help link opens the help page.', column: 'done', edits: [{ file: 'footer.html', before: 'href="/hlep"', after: 'href="/help"' }] }
    ]
  }
}

const toReview = (t: SampleTicket): SampleTicket => ({ ...t, column: 'you', ask: 'review', question: undefined, choices: undefined, turnsAt: undefined })
const toWork = (t: SampleTicket, now: number): SampleTicket => ({ ...t, column: 'working', ask: undefined, turnsAt: now + SAMPLE_WORK_MS })

export function moveSample(board: SampleBoard, now: number): SampleBoard {
  return { tickets: board.tickets.map((t) => (t.column === 'working' && (t.turnsAt ?? 0) <= now ? toReview(t) : t)) }
}

export function playSample(board: SampleBoard, action: SampleAction, now: number): SampleBoard {
  const current = moveSample(board, now)
  if (action.type === 'add') {
    const title = action.title.trim()
    if (!title) throw new Error('Enter a title')
    return { tickets: [{ id: `s${now.toString(36)}${current.tickets.length}`, title, goal: action.goal.trim(), column: 'todo' }, ...current.tickets] }
  }
  if (action.type === 'delete') return { tickets: current.tickets.filter((t) => t.id !== action.id) }
  return {
    tickets: current.tickets.map((t) => {
      if (t.id !== action.id) return t
      if (action.type === 'start') return t.column === 'todo' ? toWork(t, now) : t
      if (t.column !== 'you') return t
      if (action.type === 'answer') return t.ask === 'answer' ? { ...toWork(t, now), answer: action.choice } : t
      if (t.ask !== 'review') return t
      return action.type === 'approve' ? { ...t, column: 'done', ask: undefined } : toWork(t, now)
    })
  }
}
