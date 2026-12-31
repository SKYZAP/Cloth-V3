import type { Services } from './services'

export async function stopServices(s: Services): Promise<void> {
  s.workflows.stopScheduler()
  s.boardHub.stop()
  s.lsp.disposeAll()
  s.panel.terminals.killAll()
  s.panel.disposeWatchers()
  await Promise.allSettled([s.mcp.stop(), s.web.stop(), s.remote.stop(), s.swatches.stop(), s.containers.stopAll(), s.mcpClients.stopAll(), s.runs.stopAll(), s.lemonade.stopAll(), s.providers.settle(), s.background.stopAll()])
}
