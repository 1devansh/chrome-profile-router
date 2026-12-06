import { expect, test } from 'claude-code/testing'

import {
  addKeywords,
  bindProject,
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
import { folderKey, type Profile, projectProfileName, recommend } from './router'

const profiles: Profile[] = [
  { browser: 'Chrome', dir: 'Default', name: 'Personal', email: 'me@example.com', hasExtension: true, deviceId: '11111111-2222-4333-8444-555555555555' },
  { browser: 'Chrome', dir: 'Profile 1', name: 'Work', hasExtension: true, deviceId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
  { browser: 'Chrome', dir: 'Profile 2', name: 'My Side Project', hasExtension: true, deviceId: '99999999-8888-4777-8666-555555555555' },
]

test('folders compare by slashes and, on Windows drives, ignoring case', () => {
  expect(folderKey('C:\\Users\\me\\Proj\\')).toBe('c:/users/me/proj')
  expect(folderKey('/home/me/Proj/')).toBe('/home/me/Proj')
})

test('the deepest bound folder holding the session wins', () => {
  const config = { projects: { 'C:/work': 'Work', 'C:/work/side': 'Personal' } }
  expect(projectProfileName(config, 'C:\\work\\api')?.name).toBe('Work')
  expect(projectProfileName(config, 'c:/WORK/side/app')?.name).toBe('Personal')
  expect(projectProfileName(config, 'C:/workshop')).toBeUndefined()
})

test('precedence: named in prompt, then project, then keyword, then default', () => {
  const config = {
    default: 'Personal',
    projects: { '/code/client': 'My Side Project' },
    rules: [{ profile: 'Work', keywords: ['jira'] }],
  }
  expect(recommend(profiles, config, 'use my Personal profile for jira', '/code/client')?.source).toBe('prompt')
  expect(recommend(profiles, config, 'open jira', '/code/client')?.profile.name).toBe('My Side Project')
  expect(recommend(profiles, config, 'open jira', '/code/other')?.profile.name).toBe('Work')
  expect(recommend(profiles, config, 'check mail', '/code/other')?.source).toBe('default')
})

test('binding a project replaces an earlier binding of the same folder', () => {
  let c = bindProject({}, 'C:\\code\\app', 'Work').config
  c = bindProject(c, 'c:/code/app/', 'Personal').config
  expect(c.projects).toEqual({ 'c:/code/app': 'Personal' })
  expect(unbindProject(c, 'C:/code/app').config.projects).toEqual({})
})

test('keywords merge into the profile rule without duplicates, and come out again', () => {
  let c = addKeywords({}, 'Work', ['jira', 'confluence']).config
  c = addKeywords(c, 'work', ['JIRA', 'standup']).config
  expect(c.rules).toEqual([{ profile: 'Work', keywords: ['jira', 'confluence', 'standup'] }])
  c = removeKeywords(c, ['confluence', 'jira', 'standup']).config
  expect(c.rules).toEqual([])
})

test('default and forget', () => {
  let c = setDefault({}, 'Work').config
  c = addKeywords(c, 'Work', ['jira']).config
  c = bindProject(c, '/code/app', 'Work').config
  expect(clearDefault(c).config.default).toBeUndefined()
  const f = forgetProfile(c, 'work').config
  expect([f.default, f.rules, f.projects]).toEqual([undefined, [], {}])
})

test('a profile must exist; the error lists the choices', () => {
  expect(resolveName(profiles, 'my side project')).toEqual({ name: 'My Side Project' })
  const bad = resolveName(profiles, 'Gaming') as { error: string }
  expect(bad.error).toContain('"Work"')
})

test('command arguments: quotes, multi-word profiles, comma phrases', () => {
  expect(tokens('rule "My Side Project" a b')).toEqual(['rule', 'My Side Project', 'a', 'b'])
  expect(splitProfileAndKeywords(profiles, 'My Side Project msp, pitch deck')).toEqual({
    name: 'My Side Project',
    keywords: ['msp', 'pitch deck'],
  })
  expect(splitProfileAndKeywords(profiles, 'work jira confluence')).toEqual({ name: 'Work', keywords: ['jira', 'confluence'] })
  expect('error' in splitProfileAndKeywords(profiles, 'Gaming steam')).toBe(true)
  expect('error' in splitProfileAndKeywords(profiles, 'Work')).toBe(true)
})

test('the summary says what this folder uses', () => {
  const text = describeRules({ default: 'Work', projects: { '/code/app': 'Personal' } }, '/code/app/web')
  expect(text).toContain('Default: "Work"')
  expect(text).toContain('This folder uses "Personal"')
})
