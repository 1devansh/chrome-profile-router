// Pure edits of the rules file, so the slash commands, Claude's tool and the
// tests all change it the same way. Each returns a new Config and a sentence
// saying what changed.

import { type Config, findProfile, folderKey, type Profile, projectProfileName } from './router'

export type Change = { config: Config; said: string }

const slash = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')

/** The profile name to store for a reference, or an error naming the choices. */
export function resolveName(
  profiles: Profile[],
  ref: string,
): { name: string } | { error: string } {
  const p = findProfile(profiles, ref)
  if (p) return { name: p.name }
  const choices = profiles
    .filter(x => x.hasExtension || x.deviceId)
    .map(x => `"${x.name}"`)
    .join(', ')
  return { error: `No Chrome profile called "${ref}". Profiles with Claude in Chrome: ${choices || 'none found'}.` }
}

export function setDefault(config: Config, name: string): Change {
  return { config: { ...config, default: name }, said: `Default profile set to "${name}".` }
}

export function clearDefault(config: Config): Change {
  const { default: _, ...rest } = config
  return { config: rest, said: 'Default profile cleared: Claude will ask when no rule matches.' }
}

export function bindProject(config: Config, folder: string, name: string): Change {
  const projects = { ...(config.projects ?? {}) }
  for (const key of Object.keys(projects)) {
    if (folderKey(key) === folderKey(folder)) delete projects[key]
  }
  projects[slash(folder)] = name
  return { config: { ...config, projects }, said: `Sessions in ${slash(folder)} (and its subfolders) now use "${name}".` }
}

export function unbindProject(config: Config, folder: string): Change {
  const projects = { ...(config.projects ?? {}) }
  const before = Object.keys(projects).length
  for (const key of Object.keys(projects)) {
    if (folderKey(key) === folderKey(folder)) delete projects[key]
  }
  const removed = before - Object.keys(projects).length
  return {
    config: { ...config, projects },
    said: removed ? `${slash(folder)} no longer has its own profile.` : `${slash(folder)} had no profile of its own.`,
  }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export function addKeywords(config: Config, name: string, keywords: string[]): Change {
  const clean = [...new Set(keywords.map(k => k.trim()).filter(Boolean))]
  if (clean.length === 0) return { config, said: 'No keywords given.' }
  const rules = [...(config.rules ?? [])]
  const i = rules.findIndex(r => sameName(r.profile, name))
  if (i === -1) {
    rules.push({ profile: name, keywords: clean })
  } else {
    const had = rules[i]!.keywords ?? []
    const merged = [...had, ...clean.filter(k => !had.some(h => sameName(h, k)))]
    rules[i] = { ...rules[i]!, keywords: merged }
  }
  return {
    config: { ...config, rules },
    said: `Prompts mentioning ${clean.map(k => `"${k}"`).join(', ')} now use "${name}".`,
  }
}

export function removeKeywords(config: Config, keywords: string[]): Change {
  const drop = keywords.map(k => k.trim()).filter(Boolean)
  const rules = (config.rules ?? [])
    .map(r => ({ ...r, keywords: (r.keywords ?? []).filter(k => !drop.some(d => sameName(d, k))) }))
    .filter(r => r.keywords.length > 0)
  return { config: { ...config, rules }, said: `Removed ${drop.map(k => `"${k}"`).join(', ')} from your rules.` }
}

/** Takes a profile out of every rule, project and the default. */
export function forgetProfile(config: Config, name: string): Change {
  const rules = (config.rules ?? []).filter(r => !sameName(r.profile, name))
  const projects = Object.fromEntries(
    Object.entries(config.projects ?? {}).filter(([, p]) => !sameName(p, name)),
  )
  const next: Config = { ...config, rules, projects }
  if (config.default && sameName(config.default, name)) delete next.default
  return { config: next, said: `"${name}" removed from your default, projects and keyword rules.` }
}

/** Splits arguments on spaces, keeping "quoted phrases" together. */
export function tokens(args: string): string[] {
  const out: string[] = []
  for (const m of args.matchAll(/"([^"]*)"|'([^']*)'|“([^”]*)”|(\S+)/g)) {
    out.push(m[1] ?? m[2] ?? m[3] ?? m[4] ?? '')
  }
  return out.filter(t => t !== '')
}

/**
 * `<profile> <keywords>` where the profile may be several words: the longest
 * run of leading words that names a profile. Keywords split on commas when
 * there are any, else on spaces.
 */
export function splitProfileAndKeywords(
  profiles: Profile[],
  args: string,
): { name: string; keywords: string[] } | { error: string } {
  const words = tokens(args)
  for (let n = words.length - 1; n >= 1; n--) {
    const ref = words.slice(0, n).join(' ')
    const p = findProfile(profiles, ref)
    if (!p) continue
    const rest = words.slice(n).join(' ')
    const keywords = rest.includes(',') ? rest.split(',') : words.slice(n)
    return { name: p.name, keywords: keywords.map(k => k.trim()).filter(Boolean) }
  }
  if (words.length <= 1) return { error: 'Give a profile and at least one keyword, like: rule Work jira, confluence' }
  return resolveName(profiles, words[0] ?? '') as { error: string }
}

/** One line per setting, for /chrome-profiles and Claude's "show" action. */
export function describeRules(config: Config, cwd?: string): string {
  const lines: string[] = []
  lines.push(config.default ? `Default: "${config.default}"` : 'Default: none (Claude asks when nothing else decides)')
  const projects = Object.entries(config.projects ?? {})
  if (projects.length) {
    lines.push('Projects:')
    for (const [folder, name] of projects) lines.push(`  ${folder} → "${name}"`)
  }
  const rules = config.rules ?? []
  if (rules.length) {
    lines.push('Keyword rules (first match wins):')
    for (const r of rules) lines.push(`  "${r.profile}" ← ${(r.keywords ?? []).map(k => `"${k}"`).join(', ')}`)
  }
  if (config.strict) lines.push('Strict mode: on')
  if (cwd) {
    const here = projectProfileName(config, cwd)
    lines.push(here ? `This folder uses "${here.name}" (set on ${here.folder}).` : 'This folder has no profile of its own.')
  }
  return lines.join('\n')
}
