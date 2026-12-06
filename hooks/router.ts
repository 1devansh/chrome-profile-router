// Pure logic: no `$`, so tests can call it directly.

export const CLAUDE_IN_CHROME_EXTENSION_ID = 'fcoeoabgfenejglbffodgkkbkcdhcgfn'

export type Rule = {
  profile: string
  keywords: string[]
}

export type Config = {
  default?: string
  strict?: boolean
  showEmails?: boolean
  rules?: Rule[]
  projects?: Record<string, string>
  pins?: Record<string, string>
  userDataDirs?: string[]
  extensionId?: string
}

export type Profile = {
  browser: string
  dir: string
  name: string
  email?: string
  hasExtension: boolean
  deviceId?: string
  isPinned?: boolean
}

export type Recommendation = {
  profile: Profile
  reason: string
  isExplicit: boolean
  source: 'prompt' | 'project' | 'rule' | 'default'
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

// The extension keeps its pairing id under the key `bridgeDeviceId` in its
// LevelDB store. In a compressed .ldb block the key's head is often a
// back-reference, so only `viceId` survives as text; the value is a UUID a
// few bytes later. Anchor on the key, never on how often a UUID appears.
const DEVICE_ID = new RegExp(`(?:bridgeDeviceId|viceId)[\\s\\S]{0,16}?(${UUID})`, 'g')

/** The last device id written in one file's bytes, read as latin1 text. */
export function lastDeviceId(text: string): string | undefined {
  let found: string | undefined
  for (const match of text.matchAll(DEVICE_ID)) {
    found = match[1]
  }
  return found
}

/**
 * LevelDB files in write order: table files (.ldb, .sst) by number, then the
 * write-ahead log (.log), which holds the newest writes.
 */
export function levelDbOrder(names: string[]): string[] {
  const number = (name: string) => Number.parseInt(name, 10) || 0
  const tables = names
    .filter(n => n.endsWith('.ldb') || n.endsWith('.sst'))
    .sort((a, b) => number(a) - number(b))
  const logs = names.filter(n => n.endsWith('.log')).sort((a, b) => number(a) - number(b))
  return [...tables, ...logs]
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_INDEX = new Map([...B64].map((c, i) => [c, i]))

/** Base64 to a latin1 string: one char per byte, so binary text survives. */
export function base64ToLatin1(base64: string): string {
  const clean = base64.replace(/[^A-Za-z0-9+/]/g, '')
  const codes: number[] = []
  let out = ''
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64_INDEX.get(clean[i] ?? 'A') ?? 0
    const b = B64_INDEX.get(clean[i + 1] ?? 'A') ?? 0
    const c = B64_INDEX.get(clean[i + 2] ?? 'A') ?? 0
    const d = B64_INDEX.get(clean[i + 3] ?? 'A') ?? 0
    const n = (a << 18) | (b << 12) | (c << 6) | d
    codes.push((n >> 16) & 255)
    if (i + 2 < clean.length) codes.push((n >> 8) & 255)
    if (i + 3 < clean.length) codes.push(n & 255)
    if (codes.length >= 0x4000) {
      out += String.fromCharCode(...codes)
      codes.length = 0
    }
  }
  return out + String.fromCharCode(...codes)
}

/** Profiles listed in a browser's `Local State` JSON. */
export function profilesFromLocalState(
  json: string,
): { dir: string; name: string; email?: string }[] {
  const state = JSON.parse(json) as {
    profile?: { info_cache?: Record<string, { name?: string; user_name?: string }> }
  }
  const cache = state.profile?.info_cache ?? {}
  return Object.entries(cache).map(([dir, info]) => ({
    dir,
    name: info.name || dir,
    email: info.user_name || undefined,
  }))
}

const norm = (s: string) => s.trim().toLowerCase()

const slashed = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')

/** A folder path as compared: forward slashes, no trailing slash, and on
 * Windows (a drive letter) case ignored. */
export function folderKey(path: string): string {
  const s = slashed(path.trim())
  return /^[a-z]:\//i.test(s) ? s.toLowerCase() : s
}

/** The profile bound to the deepest folder holding `cwd`, if any. */
export function projectProfileName(
  config: Config,
  cwd: string,
): { name: string; folder: string } | undefined {
  const here = folderKey(cwd)
  let best: { name: string; folder: string } | undefined
  for (const [folder, name] of Object.entries(config.projects ?? {})) {
    const key = folderKey(folder)
    const isInside = here === key || here.startsWith(`${key}/`)
    if (isInside && (best === undefined || key.length > folderKey(best.folder).length)) {
      best = { name, folder }
    }
  }
  return best
}

/** Finds a profile by display name, folder name or email, case ignored. */
export function findProfile(profiles: Profile[], ref: string): Profile | undefined {
  const want = norm(ref)
  if (want === '') return undefined
  const exact = profiles.filter(
    p => norm(p.name) === want || norm(p.dir) === want || (p.email && norm(p.email) === want),
  )
  if (exact.length > 0) return preferPaired(exact)
  const prefix = profiles.filter(
    p =>
      norm(p.name).startsWith(want) ||
      (p.email !== undefined && norm(p.email).split('@')[0] === want),
  )
  return prefix.length === 1 ? prefix[0] : undefined
}

function preferPaired(list: Profile[]): Profile | undefined {
  return list.find(p => p.deviceId) ?? list.find(p => p.hasExtension) ?? list[0]
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A keyword matches as a whole word; one written `/like this/i` is a regex. */
export function keywordMatches(keyword: string, text: string): boolean {
  const asRegex = /^\/(.+)\/([a-z]*)$/.exec(keyword)
  if (asRegex) {
    try {
      return new RegExp(asRegex[1] ?? '', asRegex[2]).test(text)
    } catch {
      return false
    }
  }
  const k = keyword.trim()
  if (k === '') return false
  const head = /^\w/.test(k) ? '(?<![\\w])' : ''
  const tail = /\w$/.test(k) ? '(?![\\w])' : ''
  return new RegExp(`${head}${escapeRe(k)}${tail}`, 'i').test(text)
}

/**
 * A profile the prompt names itself: "use my Work profile", "in the client
 * chrome profile", "profile: Work", or a profile's email.
 */
export function explicitProfile(all: Profile[], text: string): Profile | undefined {
  // Only profiles Claude in Chrome can reach, so "profile 1" of another browser
  // or a profile without the extension is never picked by accident.
  const profiles = all.filter(p => p.hasExtension || p.deviceId)
  const patterns = [
    /\b(?:use|using|in|with|on|via|from|switch to|open|into)\s+(?:the\s+|my\s+|our\s+)?["'“]?([\w .@&'-]{1,40}?)["'”]?\s+(?:chrome\s+|browser\s+)?profile\b/gi,
    /\bprofile\s*[:=]\s*["'“]?([\w .@&'-]{1,40}?)["'”]?(?=[\s,.;!?]|$)/gi,
    /\b(?:chrome|browser)\s+profile\s+["'“]([^"'”]{1,40})["'”]/gi,
  ]
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const found = findProfile(profiles, m[1] ?? '')
      if (found) return found
    }
  }
  return undefined
}

/**
 * Which profile this prompt should use, and why; undefined when nothing says.
 * Order: a profile the prompt names, the project folder's profile, the first
 * keyword rule that matches, the default.
 */
export function recommend(
  profiles: Profile[],
  config: Config,
  text: string,
  cwd?: string,
): Recommendation | undefined {
  const named = explicitProfile(profiles, text)
  if (named) return { profile: named, reason: 'the prompt names this profile', isExplicit: true, source: 'prompt' }
  const project = cwd === undefined ? undefined : projectProfileName(config, cwd)
  const bound = project && findProfile(profiles, project.name)
  if (project && bound) {
    return { profile: bound, reason: `the profile set for the project folder ${project.folder}`, isExplicit: false, source: 'project' }
  }
  for (const rule of config.rules ?? []) {
    const hit = (rule.keywords ?? []).find(k => keywordMatches(k, text))
    if (hit === undefined) continue
    const profile = findProfile(profiles, rule.profile)
    if (profile) return { profile, reason: `their keyword rule for "${hit}"`, isExplicit: false, source: 'rule' }
  }
  if (config.default) {
    const profile = findProfile(profiles, config.default)
    if (profile) return { profile, reason: 'their default profile', isExplicit: false, source: 'default' }
  }
  return undefined
}

export function label(p: Profile, showEmails: boolean): string {
  const who = showEmails && p.email ? ` <${p.email}>` : ''
  const browser = p.browser === 'Chrome' ? '' : `${p.browser} `
  return `${browser}"${p.name}" (${p.dir})${who}`
}

export function profileTable(profiles: Profile[], showEmails: boolean): string {
  const rows = profiles
    .filter(p => p.hasExtension || p.deviceId)
    .map(p => {
      const id = p.deviceId
        ? `deviceId ${p.deviceId}${p.isPinned ? ' (pinned in config)' : ''}`
        : 'extension installed, never connected: the user must open this profile and connect Claude in Chrome once'
      return `- ${label(p, showEmails)}: ${id}`
    })
  const without = profiles.filter(p => !p.hasExtension && !p.deviceId)
  if (without.length > 0) {
    rows.push(
      `- No Claude in Chrome extension: ${without.map(p => `"${p.name}"`).join(', ')}`,
    )
  }
  return rows.join('\n')
}

export function gateMessage(
  profiles: Profile[],
  config: Config,
  rec: Recommendation | undefined,
  why: string,
  rememberTool = 'the chrome-profile-router remember tool',
): string {
  const showEmails = config.showEmails !== false
  const lines = [
    `chrome-profile-router: ${why}`,
    '',
    'Chrome profiles on this computer and the Claude in Chrome browser each one is (read from each profile\'s extension storage):',
    profileTable(profiles, showEmails) || '- none found',
    '',
  ]
  if (rec?.profile.deviceId) {
    lines.push(
      `The user has already chosen the profile for this task (${rec.reason}): ${label(rec.profile, showEmails)}. Call select_browser with deviceId ${rec.profile.deviceId}, then retry. Do not ask again${rec.source === 'prompt' ? '' : ", unless the user's current message names a different profile: what the user says now always beats their saved settings"}.`,
    )
  } else if (rec) {
    lines.push(
      rec.profile.hasExtension
        ? `The user's choice (${rec.reason}) is ${label(rec.profile, showEmails)}, but that profile has never connected Claude in Chrome. Ask the user to open that Chrome profile and connect the extension once (or call switch_browser so they can pick it in Chrome).`
        : `The user's choice (${rec.reason}) is ${label(rec.profile, showEmails)}, but Claude in Chrome is not installed in that profile. Tell the user.`,
    )
  } else {
    lines.push(
      `The user has set nothing that covers this task. Ask the user which profile to use with AskUserQuestion, one option per profile above that has a deviceId (label: the profile name), then call select_browser with its deviceId. Then offer once, in one line, to remember the choice: for this project folder, as their default, or for keywords from this task. If they say yes, call ${rememberTool}.`,
    )
  }
  lines.push(
    'If select_browser says that browser is not connected, that profile\'s Chrome window is closed: ask the user to open it. Never guess a different profile.',
  )
  return lines.join('\n')
}
