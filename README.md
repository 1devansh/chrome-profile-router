# chrome-profile-router

Makes Claude in Chrome use the right Chrome profile.

If you run the Claude in Chrome extension in more than one Chrome profile, Claude sees them as "Browser 1" and "Browser 2". It doesn't know which is your work account and which is your personal one, so it uses whichever was picked last. This mod fixes that:

1. **It names each browser.** It reads each Chrome profile's extension storage on your computer and matches the browser's device id to the profile's name and account email.
2. **It routes tasks to profiles.** You write simple keyword rules, such as "anything about Jira goes to Work". A prompt that names a profile ("use my Personal profile") always wins.
3. **It makes Claude choose before acting.** The first Chrome action in a session is held back until Claude has called `select_browser`. Claude is told which profile is which and which one this task should use. When nothing decides it, Claude is told to ask you rather than guess.

It runs entirely on your computer and sends nothing anywhere.

It's a workaround for [anthropics/claude-code#74902](https://github.com/anthropics/claude-code/issues/74902) until Claude in Chrome labels browsers by profile itself.

## Install

```
/plugin install chrome-profile-router --marketplace 1devansh/chrome-profile-router
```

Answer `y` to add the marketplace, then pick a scope (user scope covers every project).

## Set up your rules

```
/chrome-profiles          show every profile, its browser id, and what is connected
/chrome-profiles init     write a starter rules file to ~/.claude/chrome-profiles.json
```

Then edit `~/.claude/chrome-profiles.json`:

```json
{
  "default": "Work",
  "strict": false,
  "showEmails": true,
  "rules": [
    { "profile": "Personal", "keywords": ["amazon", "netflix", "my bank"] },
    { "profile": "Client X", "keywords": ["clientx.com", "/\\binvoice(s)?\\b/i"] }
  ],
  "pins": {}
}
```

| Field | What it does |
| --- | --- |
| `default` | The profile to use when no rule matches. Leave it out and Claude asks you instead. |
| `rules` | Checked in order, and the first match wins. A keyword matches as a whole word, case ignored. A keyword written `/like this/i` is a regular expression. |
| `profile` | A profile's display name (as Chrome shows it), folder name (`Default`, `Profile 3`) or account email. |
| `strict` | `true` blocks Chrome actions until the selected browser is the one the rules picked. `false` (the default) only makes Claude choose deliberately once per task. |
| `showEmails` | Set to `false` to keep account emails out of what Claude reads. |
| `pins` | `{ "Work": "<deviceId>" }` sets a profile's device id by hand if the automatic lookup ever gets it wrong. |
| `userDataDirs` | Custom browser data folders to scan instead of the standard ones. |
| `extensionId` | Only if you use a build of the extension with a different id. |

The file is read again on every prompt, so edits apply right away.

## How it decides

For each prompt:

1. A profile the prompt names wins: "use the Work profile", "in my Personal chrome profile", "profile: Work", or a profile's email address.
2. Otherwise, the first rule whose keyword appears in the prompt.
3. Otherwise, `default`.

When a prompt picks a profile, Claude gets a one-line note with that profile's device id. If Claude was already using a different browser, it has to choose again before its next Chrome action.

## When a profile has never connected

If the extension is installed in a profile but has never connected to Claude, there is no device id yet. `/chrome-profiles` shows it as "never connected". Open that Chrome profile, click the Claude extension, and connect it once.

A profile whose Chrome window is closed can't be selected. Claude is told to ask you to open it rather than fall back to another profile.

## Browsers and systems

The mod looks for Chrome, Chrome Beta, Chrome Canary, Chromium, Brave and Edge in their standard folders on Windows, macOS and Linux. It has been tested live on Windows with Chrome. The macOS and Linux paths follow Chrome's documented locations but haven't been tested yet. Reports are welcome.

## How the device id is found

The extension saves its connection id under the key `bridgeDeviceId` in its LevelDB store, in `<profile>/Local Extension Settings/fcoeoabgfenejglbffodgkkbkcdhcgfn/`. The mod reads those files and keeps the newest id. If a future version of the extension stores it differently, use `pins`.

## Known limits

- **Browser selection covers your whole account, not one session.** `select_browser` changes the browser for every Claude session on your account ([anthropics/claude-code#88057](https://github.com/anthropics/claude-code/issues/88057)). If two sessions use Chrome at the same time, the mod picking a browser in one moves the other too. The mod can't fix that; it lives in Claude in Chrome.
- **Same computer only.** The mod knows the profiles on the computer it runs on. A browser connected from another computer on your account doesn't appear in its table.
- **One extra step per task.** Claude makes one extra `select_browser` call per task (or per session) before its first Chrome action.
- **Requires Claude Code with mod support** (hooks modules). Tested on Claude Code 2.1.337.

## If something goes wrong

The mod is built to fail open. If it can't read your config or your Chrome folders, it gets out of the way and Claude in Chrome works as it did before.

## License

MIT
