import { describe, expect, it } from 'vitest'
import { modelFailure, type FailureFix } from '../src/shared/model-failure'

const CASES: [string, { providerId?: string; local?: boolean }, FailureFix, RegExp][] = [
  ['connect ECONNREFUSED 127.0.0.1:13305', { providerId: 'run-lemonade', local: true }, 'start-lemonade', /isn’t running/],
  ['Connection error.', { providerId: 'run-lemonade', local: true }, 'start-lemonade', /isn’t running/],
  ['Start Lemonade on the Run page first.', { providerId: 'run-lemonade' }, 'start-lemonade', /isn’t running/],
  ['Start vLLM in Models first.', { providerId: 'run-vllm' }, 'check-provider', /isn’t running/],
  ['fetch failed', { local: true }, 'check-provider', /isn’t running/],
  ['fetch failed', {}, 'retry', /couldn’t reach/],
  ['getaddrinfo ENOTFOUND api.example.com', {}, 'retry', /couldn’t reach/],
  ['401 {"error":{"message":"Incorrect API key provided"}}', {}, 'check-provider', /sign-in/],
  ['429 Too Many Requests', {}, 'retry', /busy/],
  ['You exceeded your current quota, please check your plan and billing details', {}, 'other-model', /credit/],
  ["This model's maximum context length is 32768 tokens", {}, 'other-model', /too long/],
  ['prompt is too long: 210000 tokens > 200000', {}, 'other-model', /too long/],
  ['404 The model `x` does not exist', {}, 'other-model', /isn’t available/],
  ['That local model was removed from the Run page. Pick another model.', { providerId: 'run-x' }, 'other-model', /isn’t available/],
  ['CUDA out of memory', { local: true }, 'other-model', /memory/],
  ['Request timed out.', {}, 'retry', /too long to answer/],
  ['502 Bad Gateway', {}, 'retry', /provider had a problem/],
  ['something nobody expected', {}, 'retry', /stopped with an error/]
]

describe('what a failed model means', () => {
  for (const [error, where, fix, title] of CASES)
    it(error, () => {
      const f = modelFailure(error, where)
      expect(f.fix).toBe(fix)
      expect(f.title).toMatch(title)
      expect(f.detail).not.toContain(error)
    })
})
