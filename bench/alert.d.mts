export const TITLE: string

export type AlertStep =
  | { action: 'open'; title: string; body: string }
  | { action: 'comment' | 'close'; number: number; body: string }
  | { action: 'none' }

export function plan(outcome: string, openIssue: { number: number } | undefined, runUrl: string): AlertStep
