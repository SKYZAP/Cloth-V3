import { SKILL_TOKEN } from './slash'
import { AGENT_TOKEN } from './mention'

/** What a sent message's text tags: skills it invokes (lowercase names) and agents (lowercase slug → name). */
export type MessageTags = { skills: ReadonlySet<string>; agents: ReadonlyMap<string, string> }

/**
 * A sent message's `/skill` and `@agent` tags as links (`#skill:name`, `#agent:slug`) that the Markdown renderer shows
 * as tokens, outside code only: in a code span or block they stay as written. Only skills the message invoked and
 * agents it knows are tagged; any other "/word" or "@word" is left alone.
 */
export function tagLinks(text: string, tags: MessageTags): string {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/g)
    .map((part, i) => {
      if (i % 2) return part
      return part
        .replace(SKILL_TOKEN, (whole, pre: string, name: string) => (tags.skills.has(name.toLowerCase()) ? `${pre}[/${name}](#skill:${encodeURIComponent(name)})` : whole))
        .replace(AGENT_TOKEN, (whole, pre: string, slug: string) => (tags.agents.has(slug.toLowerCase()) ? `${pre}[@${slug}](#agent:${encodeURIComponent(slug)})` : whole))
    })
    .join('')
}
