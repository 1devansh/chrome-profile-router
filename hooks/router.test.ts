import { expect, test } from 'claude-code/testing'

import {
  base64ToLatin1,
  explicitProfile,
  findProfile,
  gateMessage,
  keywordMatches,
  lastDeviceId,
  levelDbOrder,
  type Profile,
  profilesFromLocalState,
  recommend,
} from './router'

const A = '11111111-2222-4333-8444-555555555555'
const B = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const OTHER = '99999999-8888-4777-8666-555555555555'

const profiles: Profile[] = [
  { browser: 'Chrome', dir: 'Default', name: 'Personal', email: 'me@example.com', hasExtension: true, deviceId: A },
  { browser: 'Chrome', dir: 'Profile 1', name: 'Work', email: 'me@company.example', hasExtension: true, deviceId: B },
  { browser: 'Chrome', dir: 'Profile 2', name: 'Client X', email: 'x@client.example', hasExtension: true },
  { browser: 'Chrome', dir: 'Profile 3', name: 'Kids', hasExtension: false },
]

test('device id: full key, compressed key, newest wins, other UUIDs ignored', () => {
  expect(lastDeviceId(`junk ${OTHER} bridgeDeviceId&"${A}"`)).toBe(A)
  expect(lastDeviceId(`\x22\x04&viceId\x00\x00\x00\x00I${A}"&`)).toBe(A)
  expect(lastDeviceId(`bridgeDeviceId"${A}" ... bridgeDeviceId"${B}"`)).toBe(B)
  expect(lastDeviceId(`${OTHER} ${OTHER} ${OTHER} tabGroupId ${OTHER}`)).toBeUndefined()
})

test('leveldb files are read oldest to newest, log last', () => {
  expect(levelDbOrder(['000003.log', '000024.ldb', '000022.ldb', 'LOG', 'CURRENT'])).toEqual([
    '000022.ldb',
    '000024.ldb',
    '000003.log',
  ])
})

test('base64 decodes to one char per byte', () => {
  expect(base64ToLatin1('AP9h')).toBe('\x00\xffa')
  expect(base64ToLatin1('aGk=')).toBe('hi')
  expect(base64ToLatin1('aGV5')).toBe('hey')
})

test('Local State profiles', () => {
  const json = JSON.stringify({
    profile: { info_cache: { Default: { name: 'Personal', user_name: 'me@example.com' }, 'Profile 1': { name: '' } } },
  })
  expect(profilesFromLocalState(json)).toEqual([
    { dir: 'Default', name: 'Personal', email: 'me@example.com' },
    { dir: 'Profile 1', name: 'Profile 1', email: undefined },
  ])
})

test('a profile is found by name, folder or email', () => {
  expect(findProfile(profiles, 'work')?.dir).toBe('Profile 1')
  expect(findProfile(profiles, 'Profile 2')?.name).toBe('Client X')
  expect(findProfile(profiles, 'me@example.com')?.name).toBe('Personal')
  expect(findProfile(profiles, 'nobody')).toBeUndefined()
})

test('keywords match whole words; /regex/ keywords are regexes', () => {
  expect(keywordMatches('example.com', 'open example.com today')).toBe(true)
  expect(keywordMatches('jira', 'open the JIRA board')).toBe(true)
  expect(keywordMatches('jira', 'jirafe')).toBe(false)
  expect(keywordMatches('/\\btweet(s|ing)?\\b/i', 'Tweeting now')).toBe(true)
  expect(keywordMatches('/[/', 'anything')).toBe(false)
})

test('the prompt naming a profile wins over rules', () => {
  const config = { default: 'Personal', rules: [{ profile: 'Client X', keywords: ['invoice'] }] }
  expect(explicitProfile(profiles, 'use my Work profile to check mail')?.name).toBe('Work')
  expect(explicitProfile(profiles, 'open it in the "Client X" chrome profile')?.name).toBe('Client X')
  expect(explicitProfile(profiles, 'profile: work')?.name).toBe('Work')
  expect(recommend(profiles, config, 'use the work profile to send the invoice')?.profile.name).toBe('Work')
  expect(recommend(profiles, config, 'send the invoice')?.profile.name).toBe('Client X')
  expect(recommend(profiles, config, 'check the weather')?.reason).toContain('default profile')
  expect(explicitProfile(profiles, 'email me@company.example the report')).toBeUndefined()
  expect(explicitProfile(profiles, 'use the Kids profile')).toBeUndefined()
  expect(explicitProfile(profiles, 'use the me@company.example profile')?.name).toBe('Work')
  expect(recommend(profiles, {}, 'check the weather')).toBeUndefined()
})

test('the gate message names the device id, or says to connect', () => {
  const paired = gateMessage(profiles, {}, { profile: profiles[1]!, reason: 'a rule', isExplicit: false, source: 'rule' }, 'why')
  expect(paired).toContain(`select_browser with deviceId ${B}`)
  const unpaired = gateMessage(profiles, {}, { profile: profiles[2]!, reason: 'a rule', isExplicit: false, source: 'rule' }, 'why')
  expect(unpaired).toContain('never connected')
  expect(gateMessage(profiles, {}, undefined, 'why')).toContain('AskUserQuestion')
  const saved = gateMessage(profiles, {}, { profile: profiles[0]!, reason: 'their default profile', isExplicit: false, source: 'default' }, 'why')
  expect(saved).toContain('what the user says now always beats their saved settings')
  const named = gateMessage(profiles, {}, { profile: profiles[0]!, reason: 'the prompt names this profile', isExplicit: true, source: 'prompt' }, 'why')
  expect(named).not.toContain('saved settings')
  expect(gateMessage(profiles, { showEmails: false }, undefined, 'why')).not.toContain('@')
})
