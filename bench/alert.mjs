export const TITLE = 'Release benchmark is failing'

export function plan(outcome, openIssue, runUrl) {
  if (outcome === 'failure')
    return openIssue
      ? { action: 'comment', number: openIssue.number, body: `Failed again: ${runUrl}` }
      : { action: 'open', title: TITLE, body: `The release benchmark failed: ${runUrl}\n\nThe run's log says why. This issue closes itself after the next run that passes.` }
  if (outcome === 'success' && openIssue) return { action: 'close', number: openIssue.number, body: `Passing again: ${runUrl}` }
  return { action: 'none' }
}

async function github(path, init = {}) {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' }
  })
  if (!res.ok) throw new Error(`GitHub ${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`)
  return res.json()
}

async function main() {
  const [outcome, runUrl] = process.argv.slice(2)
  const open = await github('/issues?state=open&per_page=100')
  const step = plan(outcome, open.find((i) => i.title === TITLE && !i.pull_request), runUrl)
  if (step.action === 'open') await github('/issues', { method: 'POST', body: JSON.stringify({ title: step.title, body: step.body }) })
  if (step.action === 'comment' || step.action === 'close') await github(`/issues/${step.number}/comments`, { method: 'POST', body: JSON.stringify({ body: step.body }) })
  if (step.action === 'close') await github(`/issues/${step.number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed' }) })
  console.log(`benchmark ${outcome}: ${step.action}`)
}

if (process.argv[1]?.endsWith('alert.mjs')) await main()
