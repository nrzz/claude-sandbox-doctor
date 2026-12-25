# Changelog

All notable changes to claude-sandbox-doctor are written here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.4.0] - 2026-12-25

For Claude Code up to 2.1.358. Each statement about the binary was put to it on a CI runner; the README says on which versions.

- `check` names the `bwrap` and `socat` that Claude Code starts. From 2.1.346 on Linux that is no longer the first on the PATH: it is the first copy on the PATH that only root can change, and the first on the PATH only when there is none. When the two differ, `check` says what 2.1.345 and earlier start.
- New keys are known, where `lint` called them typos: `allowManagedExcludedCommandsOnly`, `allowNestedUserNamespaces`, `allowNewRepositories`, `limits`, `credentials.preset`, `filesystem.allow`, `deny` and `ask`, `network.allow`, `ask`, `deny`, `covers`, `trustGitOverSsh` and `allowLocalPorts`.
- `allowManagedExcludedCommandsOnly` (2.1.345): `why` leaves out every entry outside managed settings, and `lint` says so (`managed-excluded-only`).
- A value of the wrong type in managed settings no longer makes the tool drop the file: Claude Code keeps the rest of it (`managed-value`).
- Auto mode (2.1.345): `why` no longer says a sandboxed command is approved without a prompt when the user's or managed settings make auto the default mode (`approval.how` `auto-mode`, `outcome` `classifier`), and the auto-allow text names the exception.
- `show` says that saved SSH and cloud logins are hidden from sandboxed commands (2.1.341) unless `credentials.preset` is `"none"`.
- The README no longer says `autoAllowBashIfSandboxed` is on by default.
- The real-binary checks: `claude plugin validate` notes `bin/` instead of warning from 2.1.346, so `--strict` passes again; `claude -p` exits 1, not 0, for a skill whose command fails, from 2.1.346 (the skill still reaches no model, so the markdown reports still exit 0).

## [1.3.0] - 2026-12-01

- `check` no longer says the sandbox can start where every command fails. On Ubuntu 26.04 (GitHub's `ubuntu-latest` since November, [#4](https://github.com/nrzz/claude-sandbox-doctor/issues/4)) bubblewrap starts, but Ubuntu's own AppArmor profile for bwrap (`bwrap-userns-restrict`) takes the capabilities away from everything it starts, so Claude Code's seccomp helper cannot create the user namespace it needs, and every command ends with `apply-seccomp: write /proc/self/setgroups (nested userns is capability-restricted; caller must provide CAP_SYS_ADMIN)`. A second trial runs `unshare -Ur` inside the same bubblewrap command (the new `nested-userns` item); where it fails `check` fails, exits 1, says "The sandbox starts, but no command can run in it", names the cause (the label `bwrap//&unpriv_bwrap` read inside the sandbox) and gives the fixes that worked, with what each costs: the profile of the Claude Code docs in place of Ubuntu's, or the sysctl together with removing Ubuntu's profile. The trial agreed with the real binary on every setup tried; the docs' profile beside Ubuntu's, the sysctl alone, `enableWeakerNestedSandbox` and `allowNestedUserNamespaces` did not help.
- `check --live` reads `apply-seccomp: ...` in a command's result as an error of the sandbox (it had read it as "ran outside the sandbox" and "blocked").
- The trial of 1.0.0 to 1.2.0, `unshare -U sh -c 'echo deny > /proc/self/setgroups'`, fails on every machine seen, Ubuntu 24.04 with a working sandbox included, so it stays as information with that said.
- The e2e workflow has a job on `ubuntu-26.04`: `check` before the fix must say no and the real Claude Code must show the helper's error, then the profile is put in place as `check` says, and the checks and the tables run against the binary. The README's "What was verified" has the cause and the setups tried, with run ids.
- `ROADMAP.md` keeps the part that is left: `check` naming the failing step of the helper where the cause is not AppArmor. 231 automated tests, of which 193 pass and 38 are skipped without a Claude Code binary.

## [1.2.0] - 2026-11-19

- `show`, `why` and the JSON follow Claude Code 2.1.324, which turned `sandbox.autoAllowBashIfSandboxed` off when it is not set. Its settings schema says "Default: false, so sandboxed commands go through the same permission flow as any other command"; 2.1.323 read an unset value as true. An unset key is now off: `show` says "off ... (not set: off from Claude Code 2.1.324, on in 2.1.323 and earlier)", `why` says that a sandboxed call goes through the regular permission flow and why, and `show --json` has `effective.autoAllowSet`. `check --live` sets the key to `true` for its trial, so the trial's commands still run in the sandbox without a prompt.
- The real-binary checks follow 2.1.317 to 2.1.328, each release put to them through the workflow's `claude_version` input (the weekly run had been red since 9 November). The checks of the sandbox itself set `autoAllowBashIfSandboxed: true`, the approval rows recorded with it on say so, and two new rows hold the new default. The refusal to start with `failIfUnavailable` has a new second line from 2.1.323. On macOS the table's one row with backticks is not run under bash 3.2 from 2.1.317 ("this shell (bash 3.2.57) is too old to run it reliably"), and the table check tells it apart from a call that left no mark.
- The Linux jobs of the e2e run on `ubuntu-24.04`. On Ubuntu 26.04, which `ubuntu-latest` became in November 2026, every sandboxed command fails before it starts, on every version tried, while `check` says the sandbox can start: [#4](https://github.com/nrzz/claude-sandbox-doctor/issues/4). The README records the changes and the 26.04 finding. 221 automated tests, of which 187 pass and 34 are skipped without a Claude Code binary.

## [1.1.1] - 2026-10-28

- `check --live`: the fake Messages API reads each request as UTF-8 across its chunks, so a character that a chunk boundary splits in two, such as an em dash of Claude Code's system prompt, is recorded whole instead of as replacement characters. No verdict depended on it: the fake API reads only how many turns a request holds, and the verdicts come from what Claude Code prints. The tests' copy of the fake API had the same fix in 100c661.
- A test sends the fake API a request in two chunks cut inside an em dash: 221 automated tests, of which 187 pass and 34 are skipped without a Claude Code binary.

## [1.1.0] - 2026-10-17

- `lint` warns about an `allowedDomains` entry for a loopback or link-local address (`127.0.0.1`, `[::1]:8080`, `169.254.169.254`): the sandbox's proxy refuses a connection to a local address even when the host is on the list, as the documentation says. The rule is `domain-local`, severity warning, basis docs (the binary was not asked). `localhost`, `*.localhost` and `deniedDomains` are left alone.
- Contributed by [@Lumichandesu](https://github.com/Lumichandesu) in [#2](https://github.com/nrzz/claude-sandbox-doctor/pull/2), the first outside pull request, for the good first issue [#1](https://github.com/nrzz/claude-sandbox-doctor/issues/1).

## [1.0.0] - 2026-10-16

- First release. A CLI and a Claude Code plugin with one user-only skill, `/sandbox-doctor:check`.
- `check` says whether the Bash sandbox can start on this machine, without running Claude Code: on Linux and WSL2 `bwrap` and `socat`, the user-namespace limits including Ubuntu's AppArmor restriction, a trial start of bubblewrap with the flags Claude Code uses, the merged-usr question of anthropics/claude-code#99680, the `/proc/self/setgroups` write of #43454 and a container; on macOS `sandbox-exec`. On Windows and WSL1 it says there is no Bash sandbox and exits 0. `--live` also runs the real Claude Code (the one on the PATH, or `--claude <path>`) in a throwaway config against a fake API on 127.0.0.1, at zero tokens, and says whether a command ran inside the sandbox, a write outside the project was blocked and a connection to a host that is not allowed was refused. `--markdown` is the short form for the skill.
- `show` lists the merged `sandbox` settings of the managed, local, project and user files, each value with its file and line, which file wins, what it shadows, the keys and entries Claude Code leaves out (a key the file may not set; what an admin-required sandbox ignores in a repository), and the permission settings that reach the sandbox.
- `why "<command>"` says whether Claude Code runs a Bash call inside the sandbox, outside it, or refuses the retry, with the `excludedCommands` entry that matched each part, or the reason none could (the README lists them: a redirection, a substitution, a `cd`, `sudo`, `eval`, `xargs`, a shell given `-c`, `git -C`, a variable in front, a wrapper it does not read, ...), and whether `autoAllowBashIfSandboxed` approves the call without a prompt. `--retry` asks about `dangerouslyDisableSandbox`.
- `lint` finds sandbox settings that can never take effect: an `excludedCommands` entry that can never take a call out of the sandbox, a bare entry, a domain with a scheme, a path, a bad port or a star in the wrong place, a settings file Claude Code drops whole, a key the wrong file sets, `failIfUnavailable` where the sandbox cannot start, `allowedDomains` in `bypassPermissions` mode, an `allowWrite` entry for a protected path, and more (the README has the table, with which findings the real binary confirmed). `--markdown` is the short form for the skill.
- `--json` on every command. Exit codes 0, 1 (findings, a refusal, or a sandbox that cannot work) and 2 (usage).
- What the tool says about Claude Code is what the real binary did: the tests put a table of calls, a table of approvals, a table of domain entries, the rows that need managed settings, the bubblewrap command line, the merged-usr layout, the keys that do nothing and the network under each permission mode to Claude Code 2.1.289 to 2.1.302 in CI on Linux and macOS, and the Windows paths to 2.1.295 and 2.1.299 on Windows. The README's "What was verified, and how" says what was asked and what was not.
- Zero tokens for the tool. The skill is user-only, adds nothing to a request that does not use it, and hands the model at most 12 findings and 7 lines of checks.

[1.4.0]: https://github.com/nrzz/claude-sandbox-doctor/releases/tag/v1.4.0
[1.3.0]: https://github.com/nrzz/claude-sandbox-doctor/releases/tag/v1.3.0
[1.2.0]: https://github.com/nrzz/claude-sandbox-doctor/releases/tag/v1.2.0
[1.1.1]: https://github.com/nrzz/claude-sandbox-doctor/releases/tag/v1.1.1
[1.1.0]: https://github.com/nrzz/claude-sandbox-doctor/releases/tag/v1.1.0
[1.0.0]: https://github.com/nrzz/claude-sandbox-doctor/releases/tag/v1.0.0
