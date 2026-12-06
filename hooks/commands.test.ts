import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

// The slash command and Claude's remember tool, end to end through the
// engine, over a fake home folder: one Chrome install with two profiles.

const HOME = '/home/tester'
const SETTINGS = `${HOME}/.claude/chrome-profiles.json`
const CHROME = `${HOME}/.config/google-chrome`
const LOCAL_STATE = JSON.stringify({
  profile: { info_cache: { Default: { name: 'Personal' }, 'Profile 1': { name: 'Work' } } },
})

// The engine may hand a hook an absolute path in the host's own spelling
// (C:\home\tester on Windows); compare without drive or backslashes.
const key = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')

function fakeMachine(on: On, files: Map<string, string>) {
  files.set(`${CHROME}/Local State`, LOCAL_STATE)
  for (const dir of ['Default', 'Profile 1']) {
    files.set(`${CHROME}/${dir}/Local Extension Settings/fcoeoabgfenejglbffodgkkbkcdhcgfn`, '')
  }
  mock.env(on, { HOME })
  on('session.info', () => ({ value: { platform: 'linux', transcriptPath: '' } }) as never)
  on('session.root', () => ({ value: '/code/app' }) as never)
  on('fs.exists', (_, e) => ({ value: files.has(key((e as { path: string }).path)) }) as never)
  on('fs.read', (_, e) => {
    const text = files.get(key((e as { path: string }).path))
    if (text === undefined) throw new Error('ENOENT')
    return { value: text } as never
  })
  on('fs.write', (_, e) => {
    const { path, text } = e as unknown as { path: string; text: string }
    files.set(key(path), text)
    return { value: undefined } as never
  })
  on('fs.list', () => ({ value: [] }) as never)
}

const settings = (files: Map<string, string>) => JSON.parse(files.get(SETTINGS) ?? '{}')

test('slash commands save settings without hand-editing', async ($, on) => {
  const files = new Map<string, string>()
  fakeMachine(on, files)
  const run = (args: string) =>
    $.command.run({ command: 'chrome-profiles', args } as never).then(r => String(r.text))

  expect(await run('default work')).toContain('Default profile set to "Work"')
  expect(await run('use Personal')).toContain('/code/app')
  expect(await run('rule work jira, standup notes')).toContain('"standup notes"')
  expect(await run('default nobody')).toContain('No Chrome profile called "nobody"')
  expect(settings(files)).toEqual({
    default: 'Work',
    projects: { '/code/app': 'Personal' },
    rules: [{ profile: 'Work', keywords: ['jira', 'standup notes'] }],
  })

  const shown = await run('')
  expect(shown).toContain('This folder uses "Personal"')
  expect(await run('help')).toContain('/chrome-profiles use <profile>')

  await run('forget work')
  expect(settings(files)).toEqual({ projects: { '/code/app': 'Personal' }, rules: [] })
})

test('Claude saves a choice through the remember tool', async ($, on) => {
  const files = new Map<string, string>()
  fakeMachine(on, files)
  const said = await $.tool.call({
    tool: 'mcp__chrome-profile-router__remember_chrome_profile',
    action: 'add_keywords',
    profile: 'Personal',
    keywords: ['amazon'],
  } as never)
  expect(String((said as { text?: unknown }).text)).toContain('Prompts mentioning "amazon" now use "Personal"')
  expect(settings(files).rules).toEqual([{ profile: 'Personal', keywords: ['amazon'] }])
})
