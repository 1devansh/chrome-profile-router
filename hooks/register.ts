import type { EngineInterface, Register } from 'claude-code'

import {
  base64ToLatin1,
  CLAUDE_IN_CHROME_EXTENSION_ID,
  type Config,
  findProfile,
  gateMessage,
  label,
  lastDeviceId,
  levelDbOrder,
  type Profile,
  profilesFromLocalState,
  profileTable,
  type Recommendation,
  recommend,
} from './router'

type $ = EngineInterface

const CHROME_TOOL = /^mcp__.*claude-in-chrome__/
const FREE_TOOLS = new Set(['list_connected_browsers', 'select_browser', 'switch_browser'])
const CHUNK = 4 * 1024 * 1024

const slash = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')

async function homeDir($: $): Promise<string> {
  // On Windows HOME may be a Git Bash path (/c/Users/...); USERPROFILE is not.
  const profile = await $.env.get('USERPROFILE')
  if (profile) return slash(profile)
  return slash((await $.env.get('HOME')) ?? '')
}

async function configDir($: $): Promise<string> {
  const custom = await $.env.get('CLAUDE_CONFIG_DIR')
  if (custom) return slash(custom)
  return `${await homeDir($)}/.claude`
}

async function configPath($: $): Promise<string> {
  return `${await configDir($)}/chrome-profiles.json`
}

async function readConfig($: $): Promise<{ config: Config; error?: string }> {
  const path = await configPath($).catch(() => undefined)
  if (path === undefined) return { config: {} }
  if (!(await $.fs.exists(path).catch(() => false))) return { config: {} }
  try {
    return { config: JSON.parse(await $.fs.read(path)) as Config }
  } catch (err) {
    return { config: {}, error: `${path} is not valid JSON (${String(err).slice(0, 120)})` }
  }
}

/** Every Chromium user-data folder the extension could live in, by OS. */
async function userDataDirs($: $, config: Config): Promise<[string, string][]> {
  if (config.userDataDirs?.length) {
    return config.userDataDirs.map(d => ['Chrome', slash(d)])
  }
  const { platform } = await $.session.info()
  const home = await homeDir($)
  if (platform === 'windows') {
    const local = slash((await $.env.get('LOCALAPPDATA')) ?? `${home}/AppData/Local`)
    return [
      ['Chrome', `${local}/Google/Chrome/User Data`],
      ['Chrome Beta', `${local}/Google/Chrome Beta/User Data`],
      ['Chrome Canary', `${local}/Google/Chrome SxS/User Data`],
      ['Chromium', `${local}/Chromium/User Data`],
      ['Brave', `${local}/BraveSoftware/Brave-Browser/User Data`],
      ['Edge', `${local}/Microsoft/Edge/User Data`],
    ]
  }
  if (platform === 'macos') {
    const app = `${home}/Library/Application Support`
    return [
      ['Chrome', `${app}/Google/Chrome`],
      ['Chrome Beta', `${app}/Google/Chrome Beta`],
      ['Chrome Canary', `${app}/Google/Chrome Canary`],
      ['Chromium', `${app}/Chromium`],
      ['Brave', `${app}/BraveSoftware/Brave-Browser`],
      ['Edge', `${app}/Microsoft Edge`],
    ]
  }
  const cfg = `${home}/.config`
  return [
    ['Chrome', `${cfg}/google-chrome`],
    ['Chrome Beta', `${cfg}/google-chrome-beta`],
    ['Chromium', `${cfg}/chromium`],
    ['Brave', `${cfg}/BraveSoftware/Brave-Browser`],
    ['Edge', `${cfg}/microsoft-edge`],
  ]
}

async function readLatin1($: $, path: string, size: number): Promise<string> {
  let text = ''
  for (let offset = 0; offset < size; offset += CHUNK) {
    const { base64 } = await $.fs.read(path, { as: 'bytes', offset, length: CHUNK })
    text += base64ToLatin1(base64)
  }
  return text
}

async function deviceIdIn($: $, folder: string): Promise<string | undefined> {
  const entries = await $.fs.list(folder)
  const sizes = new Map(entries.filter(e => e.kind === 'file').map(e => [e.name, e.size]))
  let found: string | undefined
  for (const name of levelDbOrder([...sizes.keys()])) {
    const text = await readLatin1($, `${folder}/${name}`, sizes.get(name) ?? 0).catch(() => '')
    found = lastDeviceId(text) ?? found
  }
  return found
}

export async function scan($: $, config: Config): Promise<Profile[]> {
  const extensionId = config.extensionId ?? CLAUDE_IN_CHROME_EXTENSION_ID
  const profiles: Profile[] = []
  for (const [browser, root] of await userDataDirs($, config)) {
    const localState = `${root}/Local State`
    if (!(await $.fs.exists(localState).catch(() => false))) continue
    let listed: ReturnType<typeof profilesFromLocalState>
    try {
      listed = profilesFromLocalState(await $.fs.read(localState))
    } catch {
      continue
    }
    for (const p of listed) {
      const ext = `${root}/${p.dir}/Local Extension Settings/${extensionId}`
      const hasExtension = await $.fs.exists(ext).catch(() => false)
      const deviceId = hasExtension ? await deviceIdIn($, ext).catch(() => undefined) : undefined
      profiles.push({ browser, ...p, hasExtension, deviceId })
    }
  }
  for (const [ref, id] of Object.entries(config.pins ?? {})) {
    const p = findProfile(profiles, ref)
    if (p) Object.assign(p, { deviceId: id, isPinned: true })
  }
  return profiles
}

const TEMPLATE = (profiles: Profile[]) => {
  const names = profiles.filter(p => p.hasExtension).map(p => p.name)
  const [a = 'Work', b = 'Personal'] = names
  return `${JSON.stringify(
    {
      default: a,
      strict: false,
      showEmails: true,
      rules: [
        { profile: b, keywords: ['example-site.com', 'side project'] },
        { profile: a, keywords: ['/\\bjira\\b|\\bconfluence\\b/i'] },
      ],
      pins: {},
    },
    null,
    2,
  )}\n`
}

// Per-session state (a mod loads once per session): what Claude selected, and
// what the last prompt asked for.
let selected: string | undefined
let isUserPicked = false
let rec: Recommendation | undefined
let profiles: Profile[] | undefined

async function fresh($: $): Promise<{ config: Config; error?: string; profiles: Profile[] }> {
  const { config, error } = await readConfig($)
  const list = await scan($, config).catch(() => profiles ?? [])
  profiles = list
  return { config, error, profiles: list }
}

export const register: Register = on => {

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'chrome-profiles',
      description: 'Show which Chrome profile is which browser; "init" writes a starter rules file',
    })
    void fresh($).catch(() => undefined)
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.isMeta) return next(e)
    const { config } = await readConfig($)
    const list = profiles ?? (await fresh($)).profiles
    const found = recommend(list, config, e.text)
    if (found === undefined || (!found.isExplicit && found.reason.startsWith('the default'))) {
      rec = found ?? rec
      return next(e)
    }
    rec = found
    const id = found.profile.deviceId
    if (id && selected !== undefined && selected !== id) {
      // A new task for a different profile: ask for a fresh, deliberate pick.
      selected = undefined
      isUserPicked = false
    }
    const who = label(found.profile, config.showEmails !== false)
    const note = id
      ? `chrome-profile-router: if this task uses Chrome, use ${who} (${found.reason}): call select_browser with deviceId ${id} before any other browser tool.`
      : `chrome-profile-router: if this task uses Chrome, it belongs in ${who} (${found.reason}), which has never connected Claude in Chrome; ask the user to open that profile and connect it.`
    return next({ ...e, context: [...(e.context ?? []), note] })
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: CHROME_TOOL }, async ($, e, next) => {
    const name = e.tool.split('__').pop() ?? ''
    const input = e as unknown as { deviceId?: string }

    if (name === 'select_browser') {
      const ran = await next(e)
      if (ran.deny === undefined && !ran.isError && input.deviceId) {
        selected = input.deviceId
        isUserPicked = false
      }
      return ran
    }
    if (name === 'switch_browser') {
      const ran = await next(e)
      if (ran.deny === undefined && !ran.isError) isUserPicked = true
      return ran
    }
    if (FREE_TOOLS.has(name) || isUserPicked) return next(e)

    const want = rec?.profile.deviceId
    const { config } = await readConfig($)
    if (selected !== undefined) {
      const isWrong = config.strict === true && want !== undefined && selected !== want
      if (!isWrong) return next(e)
    }
    const { profiles: list } = await fresh($)
    const current = rec && (findProfile(list, rec.profile.dir) ?? rec.profile)
    const why =
      selected === undefined
        ? 'no Chrome browser has been chosen for this task yet, and the one in use may be the wrong profile.'
        : `strict mode is on and the selected browser is not the profile this task needs.`
    return {
      deny: gateMessage(list, config, current && { ...rec!, profile: current }, why),
    }
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'chrome-profiles' }, async ($, e) => {
    const path = await configPath($)
    const { config, error, profiles: list } = await fresh($)
    if (e.args.trim() === 'init') {
      if (await $.fs.exists(path).catch(() => false)) {
        return { text: `${path} already exists; edit it directly.` }
      }
      await $.fs.write(path, TEMPLATE(list))
      return { text: `Wrote a starter rules file to ${path}. Edit the profile names and keywords.` }
    }
    const showEmails = config.showEmails !== false
    const hasFile = await $.fs.exists(path).catch(() => false)
    const parts = [
      'Chrome profiles and their Claude in Chrome browsers:',
      profileTable(list, showEmails) || '- none found',
      '',
      hasFile
        ? `Rules: ${path}${config.default ? ` (default: ${config.default})` : ''}, ${(config.rules ?? []).length} rule(s)${config.strict ? ', strict' : ''}`
        : `No rules file yet. Run /chrome-profiles init to create ${path}.`,
    ]
    if (error) parts.push(`Problem: ${error}`)
    if (selected) {
      const p = list.find(x => x.deviceId === selected)
      parts.push(`This session is using: ${p ? label(p, showEmails) : selected}`)
    }
    return { text: parts.join('\n') }
  })
}
