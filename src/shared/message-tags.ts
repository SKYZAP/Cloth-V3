import { SKILL_TOKEN } from './slash'
import { AGENT_TOKEN } from './mention'

export type MessageTags = { skills: ReadonlySet<string>; agents: ReadonlyMap<string, string> }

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
