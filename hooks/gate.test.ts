import { expect, test } from 'claude-code/testing'

// The gate's behaviour through the engine. The Chrome tools themselves are
// stood in for by the test's own tool.call hook, which sits beneath the mod.

const ID = '11111111-2222-4333-8444-555555555555'
const tool = (name: string) => `mcp__claude-in-chrome__${name}` as const
type Ran = { deny?: string; isError?: boolean; text?: unknown }
const denied = (r: Ran) => r.deny !== undefined || r.isError === true
const why = (r: Ran) => String(r.deny ?? r.text)

test('a browser action is denied until a browser is selected, then allowed', async ($, on) => {
  const ran: string[] = []
  on('tool.call', (_, e) => {
    ran.push(e.tool)
    return { result: 'ok' } as never
  })

  const first = await $.tool.call({ tool: tool('navigate'), url: 'https://example.com', tabId: 1 } as never)
  expect(denied(first)).toBe(true)
  expect(why(first)).toContain('chrome-profile-router')
  expect(ran).toEqual([])

  const listed = await $.tool.call({ tool: tool('list_connected_browsers') } as never)
  expect(denied(listed)).toBe(false)

  const picked = await $.tool.call({ tool: tool('select_browser'), deviceId: ID } as never)
  expect(denied(picked)).toBe(false)

  const second = await $.tool.call({ tool: tool('navigate'), url: 'https://example.com', tabId: 1 } as never)
  expect(denied(second)).toBe(false)
  expect(ran).toEqual([tool('list_connected_browsers'), tool('select_browser'), tool('navigate')])
})

test('switch_browser (the user picks in Chrome) also opens the gate', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }) as never)
  await $.tool.call({ tool: tool('switch_browser') } as never)
  const after = await $.tool.call({ tool: tool('tabs_context_mcp') } as never)
  expect(denied(after)).toBe(false)
})

test('other tools are untouched', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }) as never)
  const r = await $.tool.call({ tool: 'mcp__other__navigate' } as never)
  expect(denied(r)).toBe(false)
})
