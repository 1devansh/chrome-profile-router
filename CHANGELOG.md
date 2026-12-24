# Changelog

## Unreleased

- **Dia on macOS.** Profiles in the Dia browser are found without setting `userDataDirs`.
- **Same folder name in two browsers.** When the chosen profile's folder name also exists in another browser (both have a `Default`), Claude is now given the chosen browser's device id. Before, it could be given the other browser's.

## 0.2.1

- **What you say now beats your saved settings.** When a default, project or keyword picks a profile, Claude is now told that a different profile named in your current message ("open this in Personal") wins. Before, the message called the saved choice final, which could push Claude to ignore what you just asked for.

## 0.2.0

Setting up no longer means editing a JSON file.

- **Tell Claude in plain words.** "Always use Personal for anything on amazon.com", "Work is my default" and similar requests are saved through a new `remember_chrome_profile` tool.
- **Learn as you go.** When nothing picks a profile, Claude asks you, then offers to remember the answer.
- **Project folders.** `/chrome-profiles use <profile>` ties the current project folder (and its subfolders) to a profile. It comes after a profile named in the prompt and before keyword rules.
- **Commands.** `/chrome-profiles` now takes `use`, `default`, `rule`, `unrule`, `forget`, `strict` and `help`. Profile names can be several words without quotes.
- **No placeholder rules.** `/chrome-profiles init` no longer writes example rules. The 0.1.0 template filled in your real profile names with made-up keywords and a default you never chose. If you ran `init` on 0.1.0 and never edited the file, delete `~/.claude/chrome-profiles.json`; 0.2.0 creates a fresh one when you first save a choice.

## 0.1.0

- Names each Claude in Chrome browser by its Chrome profile and account, read from each profile's extension storage.
- Holds the first Chrome action of a task until Claude has called `select_browser`.
- Keyword rules, a default profile and strict mode in `~/.claude/chrome-profiles.json`.
- `/chrome-profiles` and `/chrome-profiles init`.
