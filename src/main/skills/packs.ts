export const PACK_SKILLS: Record<string, readonly string[]> = {
  '3d': ['3d-modeling', 'threejs-environments', '3d-game-toolkit', '3d-webgl-environments']
}

export function packOfSkill(name: string): string | null {
  return Object.entries(PACK_SKILLS).find(([, names]) => names.includes(name))?.[0] ?? null
}
