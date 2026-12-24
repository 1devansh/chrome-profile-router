import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

// Dia on macOS, beside Chrome. Both browsers have a folder called "Default".

const HOME = '/Users/tester'
const APP = `${HOME}/Library/Application Support`
const EXT = 'Local Extension Settings/fcoeoabgfenejglbffodgkkbkcdhcgfn'
const CHROME_ID = '11111111-2222-4333-8444-555555555555'
const DIA_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

const key = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')

function fakeMac(on: On, config: object) {
  const files = new Map<string, string>([[`${HOME}/.claude/chrome-profiles.json`, JSON.stringify(config)]])
  const install = (root: string, name: string, id: string) => {
    files.set(`${root}/Local State`, JSON.stringify({ profile: { info_cache: { Default: { name } } } }))
    files.set(`${root}/Default/${EXT}`, '')
    files.set(`${root}/Default/${EXT}/000003.log`, `bridgeDeviceId&"${id}"`)
  }
  install(`${APP}/Google/Chrome`, 'Personal', CHROME_ID)
  install(`${APP}/Dia/User Data`, 'Work', DIA_ID)
  mock.env(on, { HOME })
  on('session.info', () => ({ value: { platform: 'macos', transcriptPath: '' } }) as never)
  on('session.root', () => ({ value: '/code/app' }) as never)
  on('fs.exists', (_, e) => ({ value: files.has(key((e as { path: string }).path)) }) as never)
  on('fs.list', () => ({ value: [{ name: '000003.log', kind: 'file', size: 60 }] }) as never)
  on('fs.read', (_, e) => {
    const { path, as } = e as unknown as { path: string; as?: string }
    const text = files.get(key(path))
    if (text === undefined) throw new Error('ENOENT')
    return { value: as === 'bytes' ? { base64: btoa(text) } : text } as never
  })
}

test('Dia profiles are found on macOS', async ($, on) => {
  fakeMac(on, {})
  const shown = String((await $.command.run({ command: 'chrome-profiles', args: '' } as never)).text)
  expect(shown).toContain(`Dia "Work" (Default): deviceId ${DIA_ID}`)
  expect(shown).toContain(`"Personal" (Default): deviceId ${CHROME_ID}`)
})

test('the gate keeps the chosen browser when two share a folder name', async ($, on) => {
  fakeMac(on, { default: 'Work' })
  on('tool.call', () => ({ result: 'ok' }) as never)
  const r = (await $.tool.call({ tool: 'mcp__claude-in-chrome__navigate', url: 'https://example.com', tabId: 1 } as never)) as { deny?: string; text?: unknown }
  expect(String(r.deny ?? r.text)).toContain(`Call select_browser with deviceId ${DIA_ID}`)
})
