import type { EngineInterface, Register } from 'claude-code'

import {
  addKeywords,
  bindProject,
  type Change,
  clearDefault,
  describeRules,
  forgetProfile,
  removeKeywords,
  resolveName,
  setDefault,
  splitProfileAndKeywords,
  tokens,
  unbindProject,
} from './config'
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
      ['Dia', `${app}/Dia/User Data`],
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

async function writeConfig($: $, config: Config): Promise<void> {
  await $.fs.write(await configPath($), `${JSON.stringify(config, null, 2)}\n`)
}

async function projectRoot($: $): Promise<string | undefined> {
  return $.session.root().catch(() => undefined)
}

const HELP = `/chrome-profiles                      show your profiles, which browser each is, and your settings
/chrome-profiles use <profile>        this project folder always uses <profile>
/chrome-profiles use none             this project folder goes back to the other settings
/chrome-profiles default <profile>    the profile for anything nothing else decides
/chrome-profiles default none         no default: Claude asks instead
/chrome-profiles rule <profile> <keywords>   prompts with these words use <profile> (commas for phrases)
/chrome-profiles unrule <keywords>    remove keywords from your rules
/chrome-profiles forget <profile>     remove <profile> from every setting
/chrome-profiles strict on|off        on: Chrome stays blocked until the chosen profile is selected

Or just tell Claude: "always use Personal for anything on amazon.com", "Work is my default", "use my Personal profile in this project".`

const REMEMBER_TOOL = 'remember_chrome_profile'

const REMEMBER_DESCRIPTION = `Saves which Chrome profile Claude in Chrome should use, in the user's chrome-profile-router settings, so future sessions pick the right profile without asking.

Call it only when the user asks to set or change this ("always use Personal for anything on amazon.com", "Work is my default", "use my Client X profile in this project", "stop using Personal for netflix"), or says yes to your offer to remember a profile they just picked. Never call it on your own guess.

Actions:
- bind_project: sessions in a project folder (default: this session's project) use \`profile\`. Best when a project maps to one account.
- set_default / clear_default: the profile for anything nothing else decides.
- add_keywords / remove_keywords: prompts containing these words or phrases use \`profile\`. Prefer specific words (site names, account names, project names); avoid common words.
- forget_profile: remove \`profile\` from every setting.
- show: list the profiles and current settings.

\`profile\` is a Chrome profile's name, folder or account email. Order of precedence: a profile named in the prompt, then the project folder, then keywords, then the default.`

async function applyAction(
  $: $,
  action: string,
  args: { profile?: string; keywords?: string[]; folder?: string },
): Promise<string> {
  const { config, error, profiles: list } = await fresh($)
  if (error) return `Can't change your settings: ${error}`
  const root = (args.folder?.trim() || (await projectRoot($))) ?? ''
  const show = () => `${describeRules(config, root || undefined)}`
  const needName = (): { name: string } | { error: string } =>
    args.profile ? resolveName(list, args.profile) : { error: 'Name the profile.' }

  let change: Change | undefined
  switch (action) {
    case 'show':
      return `Profiles:\n${profileTable(list, config.showEmails !== false)}\n\n${show()}`
    case 'clear_default':
      change = clearDefault(config)
      break
    case 'remove_keywords':
      change = removeKeywords(config, args.keywords ?? [])
      break
    case 'unbind_project':
      if (!root) return 'No project folder to change.'
      change = unbindProject(config, root)
      break
    case 'set_default':
    case 'bind_project':
    case 'add_keywords':
    case 'forget_profile': {
      const got = needName()
      if ('error' in got) return got.error
      if (action === 'set_default') change = setDefault(config, got.name)
      else if (action === 'forget_profile') change = forgetProfile(config, got.name)
      else if (action === 'add_keywords') change = addKeywords(config, got.name, args.keywords ?? [])
      else if (!root) return 'No project folder to bind.'
      else change = bindProject(config, root, got.name)
      break
    }
    default:
      return `Unknown action "${action}".`
  }
  await writeConfig($, change.config)
  return change.said
}

// Per-session state (a mod loads once per session): what Claude selected, and
// what the last prompt asked for.
let selected: string | undefined
let isUserPicked = false
let rec: Recommendation | undefined
let profiles: Profile[] | undefined
const DEFAULT_TOOL = `mcp__chrome-profile-router__${REMEMBER_TOOL}` as const
let rememberTool: string = DEFAULT_TOOL

async function serveRemember($: $, e: unknown): Promise<never> {
  const input = e as { action?: string; profile?: string; keywords?: string[]; folder?: string }
  const text = await applyAction($, input.action ?? 'show', input)
  return { result: text, content: [{ type: 'text', text }] } as never
}

async function fresh($: $): Promise<{ config: Config; error?: string; profiles: Profile[] }> {
  const { config, error } = await readConfig($)
  const list = await scan($, config).catch(() => profiles ?? [])
  profiles = list
  return { config, error, profiles: list }
}

async function runCommand($: $, raw: string): Promise<string> {
  const words = tokens(raw)
  const verb = (words[0] ?? '').toLowerCase()
  const rest = raw.trim().slice(raw.trim().indexOf(words[0] ?? '') + (words[0]?.length ?? 0)).trim()
  const isNone = /^(none|off|clear|nothing|-)$/i.test(rest)

  switch (verb) {
    case '':
    case 'show':
    case 'list':
      return showAll($)
    case 'help':
      return HELP
    case 'use':
    case 'project':
      return isNone ? applyAction($, 'unbind_project', {}) : applyAction($, 'bind_project', { profile: rest })
    case 'unuse':
      return applyAction($, 'unbind_project', {})
    case 'default':
      return isNone ? applyAction($, 'clear_default', {}) : applyAction($, 'set_default', { profile: rest })
    case 'rule':
    case 'rules':
    case 'keywords': {
      const { profiles: list } = await fresh($)
      const split = splitProfileAndKeywords(list, rest)
      if ('error' in split) return split.error
      return applyAction($, 'add_keywords', { profile: split.name, keywords: split.keywords })
    }
    case 'unrule': {
      const keywords = rest.includes(',') ? rest.split(',') : tokens(rest)
      return applyAction($, 'remove_keywords', { keywords })
    }
    case 'forget':
      return applyAction($, 'forget_profile', { profile: rest })
    case 'strict': {
      const { config, error } = await readConfig($)
      if (error) return `Can't change your settings: ${error}`
      const isOn = /^(on|true|yes|1)$/i.test(rest)
      await writeConfig($, { ...config, strict: isOn })
      return isOn
        ? 'Strict mode on: Chrome stays blocked until the profile your settings pick is selected.'
        : 'Strict mode off: Claude has to pick a browser deliberately, then may act.'
    }
    case 'init': {
      const path = await configPath($)
      if (!(await $.fs.exists(path).catch(() => false))) await writeConfig($, { rules: [], projects: {} })
      return `Settings file: ${path}. You don't need to edit it by hand:\n\n${HELP}`
    }
    default:
      return `Unknown option "${verb}".\n\n${HELP}`
  }
}

async function showAll($: $): Promise<string> {
  const path = await configPath($)
  const { config, error, profiles: list } = await fresh($)
  const showEmails = config.showEmails !== false
  const parts = [
    'Chrome profiles and their Claude in Chrome browsers:',
    profileTable(list, showEmails) || '- none found',
    '',
    describeRules(config, await projectRoot($)),
  ]
  if (error) parts.push(`Problem: ${error}`)
  if (selected) {
    const p = list.find(x => x.deviceId === selected)
    parts.push(`This session is using: ${p ? label(p, showEmails) : selected}`)
  }
  parts.push('', `Settings are saved in ${path}. Change them with "/chrome-profiles help", or just tell Claude.`)
  return parts.join('\n')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'chrome-profiles',
      description: 'Which Chrome profile Claude in Chrome uses: show, use <profile>, default <profile>, rule <profile> <words>, help',
    })
    const made = await $.tool
      .register({
        name: REMEMBER_TOOL,
        title: 'Remember Chrome profile',
        isDeferred: false,
        description: REMEMBER_DESCRIPTION,
        searchHint: 'chrome profile browser remember default project keywords',
        inputSchema: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: [
                'bind_project',
                'unbind_project',
                'set_default',
                'clear_default',
                'add_keywords',
                'remove_keywords',
                'forget_profile',
                'show',
              ],
            },
            profile: { type: 'string', description: "A Chrome profile's name, folder or account email" },
            keywords: { type: 'array', items: { type: 'string' }, description: 'Words or phrases, for add_keywords and remove_keywords' },
            folder: { type: 'string', description: "For bind_project and unbind_project; default: this session's project folder" },
          },
          required: ['action'],
        },
      })
      .catch(() => undefined)
    if (made && made.tool !== DEFAULT_TOOL) {
      // Installed under another name: serve that name too.
      rememberTool = made.tool
      on('tool.run', { tool: made.tool as typeof DEFAULT_TOOL }, serveRemember)
    }
    void fresh($).catch(() => undefined)
    return next(e)
  })

  on('tool.run', { tool: DEFAULT_TOOL }, serveRemember)

  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.isMeta) return next(e)
    const { config } = await readConfig($)
    const list = profiles ?? (await fresh($)).profiles
    const found = recommend(list, config, e.text, await projectRoot($))
    if (found === undefined || found.source === 'default' || found.source === 'project') {
      rec = found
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

    const { config } = await readConfig($)
    if (selected !== undefined) {
      const want = rec?.profile.deviceId
      const isWrong = config.strict === true && want !== undefined && selected !== want
      if (!isWrong) return next(e)
    }
    const { profiles: list } = await fresh($)
    const base = rec ?? recommend(list, config, '', await projectRoot($))
    // Match the browser too: Chrome and Dia can both have a "Default" folder.
    const now = base && list.find(p => p.browser === base.profile.browser && p.dir === base.profile.dir)
    const current = base && { ...base, profile: now ?? base.profile }
    const why =
      selected === undefined
        ? 'no Chrome browser has been chosen for this task yet, and the one in use may be the wrong profile.'
        : 'strict mode is on and the selected browser is not the profile this task needs.'
    return { deny: gateMessage(list, config, current, why, rememberTool) }
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'chrome-profiles' }, async ($, e) => ({
    text: await runCommand($, e.args).catch(err => `chrome-profiles failed: ${String(err).slice(0, 200)}`),
  }))
}
