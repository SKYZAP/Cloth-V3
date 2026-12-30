const HOST = /^(?:[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?(?::\d+)?\/)?/
const PATH = /^[a-z0-9]+(?:(?:\.|__?|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:\.|__?|-+)[a-z0-9]+)*)*(?::\w[\w.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/

export function imageProblem(image: string): string | null {
  const name = image.trim()
  if (!name) return 'Type an image name, like node:22'
  if (PATH.test(name) || PATH.test(name.replace(HOST, ''))) return null
  return `“${name.slice(0, 80)}” isn’t an image name. Use one like node:22`
}
