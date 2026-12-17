;(window as unknown as { cloth: unknown }).cloth = {
  remote: false,
  platform: 'win32',
  invoke: async () => ({ ok: false, error: 'Not available in exported apps' }),
  onEvent: () => () => undefined
}
export {}
