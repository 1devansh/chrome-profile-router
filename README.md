# chrome-profile-router

Makes Claude in Chrome use the right Chrome profile.

If you run the Claude in Chrome extension in more than one Chrome profile, Claude sees them as "Browser 1" and "Browser 2". It doesn't know which is your work account and which is your personal one, so it uses whichever was picked last. This mod fixes that:

1. **It names each browser.** It reads each Chrome profile's extension storage on your computer and matches the browser's device id to the profile's name and account email.
2. **It makes Claude choose before acting.** The first Chrome action of a task is held back until Claude has called `select_browser`. Claude is told which profile is which and which one you want.
3. **It remembers what you want.** You tell Claude in plain words, or use a short command. A project folder, a few keywords, or a default can each pick a profile, with no file to edit.

It runs entirely on your computer and sends nothing anywhere.

It's a workaround for [anthropics/claude-code#74902](https://github.com/anthropics/claude-code/issues/74902) until Claude in Chrome labels browsers by profile itself.

## Install

```
/plugin install chrome-profile-router --marketplace 1devansh/chrome-profile-router
```

Answer `y` to add the marketplace, then pick a scope (user scope covers every project).

To update later, run `claude plugin update chrome-profile-router@chrome-profile-router` in a terminal, then restart Claude Code.

## Tell it which profile to use

Ask Claude. Any of these work:

> always use my Personal profile for anything on amazon.com or netflix
>
> Work is my default
>
> use the Personal profile in this project
>
> stop using Personal for netflix

Claude saves the choice with the mod's `remember_chrome_profile` tool. The save goes through Claude Code's normal permission check, like any other tool, and Claude is told to call it only when you ask or accept its offer.

**Or let it learn as you go.** When nothing decides which profile a task needs, Claude asks you. After you answer, it offers to remember the choice for this project, as your default, or for keywords from the task.

**Or use the command:**

```
/chrome-profiles                         show your profiles, which browser each is, and your settings
/chrome-profiles use Work                this project folder (and its subfolders) always uses Work
/chrome-profiles use none                this project goes back to your other settings
/chrome-profiles default Personal        the profile for anything nothing else decides
/chrome-profiles default none            no default: Claude asks instead
/chrome-profiles rule Personal amazon, netflix   prompts containing these words use Personal
/chrome-profiles unrule netflix          remove keywords from your rules
/chrome-profiles forget Client X         remove Client X from every setting
/chrome-profiles strict on               Chrome stays blocked until the chosen profile is selected
/chrome-profiles help                    all of the above
```

A profile can be named by its display name, as Chrome shows it ("My Side Project" works without quotes), its folder (`Default`, `Profile 3`), or its account email. Keywords are split on commas when there are any, otherwise on spaces.

## How it decides

For each prompt, the first of these that applies picks the profile:

1. **The prompt names one:** "use the Work profile", "in my Personal chrome profile", "profile: Work", "use the me@company.com profile". Claude also understands plainer wording like "open this in Personal" by itself, and is told that what you say in the current message always beats your saved settings.
2. **The project folder:** the session's project folder, or the nearest parent folder, has a profile set with `use`.
3. **A keyword rule:** the first rule with a keyword in the prompt. Keywords match whole words, case ignored.
4. **Your default.**
5. **Nothing:** Claude asks you, and offers to remember your answer.

Project folders are usually the most reliable signal, because projects tend to belong to one account. Keywords are handy for one-off sites ("amazon" goes to Personal), but common words misfire, so keep them specific.

When a prompt picks a different profile from the one Claude is using, Claude has to choose again before its next Chrome action.

## When a profile has never connected

If the extension is installed in a profile but has never connected to Claude, there is no device id yet. `/chrome-profiles` shows it as "never connected". Open that Chrome profile, click the Claude extension, and connect it once.

A profile whose Chrome window is closed can't be selected. Claude is told to ask you to open it rather than fall back to another profile.

## The settings file

Everything is saved in `~/.claude/chrome-profiles.json` (or under `CLAUDE_CONFIG_DIR` if you set it). You never need to open it, but you can:

```json
{
  "default": "Work",
  "projects": { "C:/code/client-site": "Client X" },
  "rules": [
    { "profile": "Personal", "keywords": ["amazon", "netflix"] },
    { "profile": "Client X", "keywords": ["clientx.com", "/\\binvoice(s)?\\b/i"] }
  ],
  "strict": false
}
```

| Field | What it does |
| --- | --- |
| `default` | The profile used when nothing else decides. Leave it out and Claude asks. |
| `projects` | Folder → profile. Applies to sessions in that folder and its subfolders; the deepest match wins. |
| `rules` | Checked in order, and the first match wins. A keyword written `/like this/i` is a regular expression. |
| `strict` | `true` blocks Chrome actions until the selected browser is the one your settings pick. `false` (the default) only makes Claude choose deliberately. |
| `showEmails` | `false` keeps account emails out of what Claude reads. |
| `pins` | `{ "Work": "<deviceId>" }` sets a device id by hand if the automatic lookup ever gets it wrong. |
| `userDataDirs` | Custom browser data folders to scan instead of the standard ones. |
| `extensionId` | Only for a build of the extension with a different id. |

The file is read again on every prompt, so changes apply immediately.

## Browsers and systems

The mod looks for Chrome, Chrome Beta, Chrome Canary, Chromium, Brave and Edge in their standard folders on Windows, macOS and Linux, and for Dia on macOS. It has been tested live on Windows with Chrome, and on macOS with Chrome and Dia. The Linux paths, and those for the other browsers on macOS, follow the documented locations but haven't been tested yet. Reports are welcome.

## Known limits

- **Browser selection covers your whole account, not one session.** `select_browser` changes the browser for every Claude session on your account ([anthropics/claude-code#88057](https://github.com/anthropics/claude-code/issues/88057)). If two sessions use Chrome at the same time, the mod picking a browser in one moves the other too. The mod can't fix that; it lives in Claude in Chrome.
- **Same computer only.** The mod knows the profiles on the computer it runs on. A browser connected from another computer on your account doesn't appear in its table.
- **One extra step per task.** Claude makes one extra `select_browser` call per task (or per session) before its first Chrome action.
- **Requires Claude Code with mod support** (hooks modules). Tested on Claude Code 2.1.337.

## How the device id is found

The extension saves its connection id under the key `bridgeDeviceId` in its LevelDB store, in `<profile>/Local Extension Settings/fcoeoabgfenejglbffodgkkbkcdhcgfn/`. The mod reads those files and keeps the newest id. If a future version of the extension stores it differently, use `pins`.

## If something goes wrong

The mod is built to fail open. If it can't read your settings or your Chrome folders, it gets out of the way and Claude in Chrome works as it did before. If your settings file isn't valid JSON, `/chrome-profiles` tells you, and changes are refused rather than overwriting it.

## Development

```
claude plugin validate .
claude plugin test .
claude --plugin-dir .      # run a session with your working copy loaded
```

## Support

If this saved you some wrong-profile mix-ups, you can [buy me a coffee](https://buymeacoffee.com/1devanshbuilds). Bug reports and pull requests are welcome too.

## License

MIT
