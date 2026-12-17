import { describe, it, expect, beforeEach } from 'vitest'
import { resolveOverviewToggle, resolveOverviewUnpin, resolveSidebarToggle, useHarness } from '../src/renderer/src/lib/harness'

describe('Harness overhaul store (useHarness)', () => {
  beforeEach(() => {
    useHarness.setState({
      density: 'normal',
      bottomOpen: false,
      bottomHeight: 220,
      bottomTab: 'terminal',
      sideChatOpen: false,
      overviewOpen: false,
      zenMode: false,
      lastLibraryPage: 'agents',
      gitChanges: {},
      pendingDiffComment: null,
      inspectorToggleSeq: 0,
      inspectorTargetTab: null
    })
  })

  it('cycles output density compact -> normal -> verbose -> compact', () => {
    expect(useHarness.getState().density).toBe('normal')
    expect(useHarness.getState().cycleDensity()).toBe('verbose')
    expect(useHarness.getState().density).toBe('verbose')
    expect(useHarness.getState().cycleDensity()).toBe('compact')
    expect(useHarness.getState().density).toBe('compact')
    expect(useHarness.getState().cycleDensity()).toBe('normal')
  })

  it('toggles bottom worktree drawer and switches tabs cleanly', () => {
    useHarness.getState().toggleBottom('terminal')
    expect(useHarness.getState().bottomOpen).toBe(true)
    expect(useHarness.getState().bottomTab).toBe('terminal')

    // Requesting a different tab while open keeps the drawer open and switches tab
    useHarness.getState().toggleBottom('local-logs')
    expect(useHarness.getState().bottomOpen).toBe(true)
    expect(useHarness.getState().bottomTab).toBe('local-logs')

    // Requesting the same active tab toggles the drawer closed
    useHarness.getState().toggleBottom('local-logs')
    expect(useHarness.getState().bottomOpen).toBe(false)
  })

  it('clamps bottom drawer height within safe viewport bounds', () => {
    useHarness.getState().setBottomHeight(40)
    expect(useHarness.getState().bottomHeight).toBe(140)
    useHarness.getState().setBottomHeight(9999)
    expect(useHarness.getState().bottomHeight).toBe(520)
    useHarness.getState().setBottomHeight(280)
    expect(useHarness.getState().bottomHeight).toBe(280)
  })

  it('tracks inline diff comments and consumes only matching seq', () => {
    useHarness.getState().sendDiffComment({
      sessionId: 's1',
      file: 'src/App.tsx',
      line: 42,
      code: 'const x = 1',
      text: 'Rename x to count'
    })
    const req = useHarness.getState().pendingDiffComment
    expect(req).toBeTruthy()
    expect(req?.file).toBe('src/App.tsx')
    expect(req?.line).toBe(42)

    // Wrong seq does not clear it
    useHarness.getState().consumeDiffComment((req?.seq ?? 0) + 99)
    expect(useHarness.getState().pendingDiffComment).not.toBeNull()

    // Exact seq clears it
    useHarness.getState().consumeDiffComment(req!.seq)
    expect(useHarness.getState().pendingDiffComment).toBeNull()
  })

  it('tracks side chat, inspector toggles, last library page, and per-session git counts', () => {
    useHarness.getState().toggleSideChat()
    expect(useHarness.getState().sideChatOpen).toBe(true)
    useHarness.getState().toggleSideChat()
    expect(useHarness.getState().sideChatOpen).toBe(false)

    useHarness.getState().requestToggleInspector('git')
    expect(useHarness.getState().inspectorToggleSeq).toBe(1)
    expect(useHarness.getState().inspectorTargetTab).toBe('git')

    useHarness.getState().setLastLibraryPage('swatches')
    expect(useHarness.getState().lastLibraryPage).toBe('swatches')

    useHarness.getState().setGitChanges('sess-1', 5)
    expect(useHarness.getState().gitChanges['sess-1']).toBe(5)
  })

  it('auto-pins floating Overview into the Right Sidebar when sidebar is toggled open', () => {
    // Overview open + Sidebar closed -> clicking sidebar auto-pins Overview inside sidebar and closes floating HUD
    const res = resolveSidebarToggle(false, ['setup'], true)
    expect(res).toEqual({
      panelOpen: true,
      overviewOpen: false,
      tabs: ['setup', 'overview'],
      activeTab: 'overview',
      picker: false
    })

    // Sidebar closed + Overview closed -> normal sidebar open without forcing Overview tab
    expect(resolveSidebarToggle(false, ['setup'], false)).toEqual({
      panelOpen: true,
      overviewOpen: false
    })

    // Sidebar open -> clicking sidebar closes it and keeps floating Overview closed
    expect(resolveSidebarToggle(true, ['setup', 'overview'], false)).toEqual({
      panelOpen: false,
      overviewOpen: false
    })
  })

  it('enforces mutual exclusivity on Overview toggle and unpin', () => {
    // When sidebar is closed, overview button toggles floating Overview HUD
    expect(resolveOverviewToggle(false, ['setup'], 'setup', false, false)).toEqual({
      panelOpen: false,
      overviewOpen: true
    })
    expect(resolveOverviewToggle(false, ['setup'], 'setup', false, true)).toEqual({
      panelOpen: false,
      overviewOpen: false
    })

    // When sidebar is already open, overview button switches to pinned Overview tab (never opens floating HUD)
    expect(resolveOverviewToggle(true, ['setup'], 'setup', false, false)).toEqual({
      panelOpen: true,
      overviewOpen: false,
      tabs: ['setup', 'overview'],
      activeTab: 'overview',
      picker: false
    })

    // Clicking overview button again while viewing pinned Overview tab removes it back to Setup
    expect(resolveOverviewToggle(true, ['setup', 'overview'], 'overview', false, false)).toEqual({
      panelOpen: true,
      overviewOpen: false,
      tabs: ['setup'],
      activeTab: 'setup',
      picker: false
    })

    // Unpinning Overview pops it out to floating HUD and closes sidebar so both never coexist
    expect(resolveOverviewUnpin(['setup', 'overview'])).toEqual({
      panelOpen: false,
      overviewOpen: true,
      tabs: ['setup'],
      activeTab: 'setup',
      picker: false
    })
  })

  it('tracks overviewOpen and zenMode flags in store', () => {
    useHarness.getState().toggleOverview()
    expect(useHarness.getState().overviewOpen).toBe(true)
    useHarness.getState().setZenMode(true)
    expect(useHarness.getState().zenMode).toBe(true)
  })
})
