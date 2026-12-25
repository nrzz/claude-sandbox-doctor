// What this machine offers the Bash sandbox: the system, the programs Claude Code starts (bubblewrap and socat on Linux and
// WSL2, sandbox-exec on macOS), and a few trial runs that show whether the sandbox can start here. It does not run Claude Code
// (`--live`, src/live.mjs, does).
//
// The trial runs start only the programs named below, with the same kind of mounts Claude Code uses (read from the
// bubblewrap command line of Claude Code 2.1.301 on Ubuntu 24.04 in CI: `--new-session --die-with-parent --unshare-net
// --ro-bind / / --dev /dev --unshare-pid --unshare-user --cap-drop ALL --proc /proc`), and they change nothing on the machine.
// Every system call goes through the `sys` object, so the tests can play a machine that is not the one they run on.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

/** The real machine, as the functions below ask for it. */
export function realSys(env = process.env) {
  return {
    platform: process.platform,
    env,
    arch: os.arch(),
    release: os.release(),
    readFile: (p) => fs.readFileSync(p, "utf8"),
    exists: (p) => fs.existsSync(p),
    isSymlink: (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } },
    readLink: (p) => { try { return fs.readlinkSync(p); } catch { return null; } },
    which(name) { return this.all(name)[0] || null; },
    all(name) {
      const found = [];
      for (const d of String(env.PATH || env.Path || "").split(path.delimiter).filter(Boolean)) {
        const p = path.join(d, name);
        try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) found.push(p); } catch { /* not here */ }
      }
      return found;
    },
    stat: (p) => { try { const s = fs.statSync(p); return { uid: s.uid, mode: s.mode }; } catch { return null; } },
    realPath: (p) => { try { return fs.realpathSync(p); } catch { return p; } },
    exec(file, args, { timeout = 15000 } = {}) {
      const r = spawnSync(file, args, { encoding: "utf8", timeout, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...env, LC_ALL: "C" } });
      return { status: r.status, signal: r.signal, stdout: r.stdout || "", stderr: r.stderr || "", error: r.error ? String(r.error.code || r.error.message) : null };
    },
  };
}

const first = (s) => String(s || "").split("\n").map((l) => l.trim()).find(Boolean) || "";
const tryRead = (sys, p) => { try { return sys.readFile(p).trim(); } catch { return null; } };

/**
 * { id, label, claude, hasSandbox, detail }: "linux", "wsl1", "wsl2", "macos", "windows", or "other". `claude` is the name Claude
 * Code uses for it in `enabledPlatforms` (linux, wsl, macos, windows).
 */
export function detectPlatform(sys) {
  if (sys.platform === "win32") return { id: "windows", label: "Windows", claude: "windows", hasSandbox: false, detail: "" };
  if (sys.platform === "darwin") {
    const r = sys.exec("sw_vers", ["-productVersion"]);
    const v = r.status === 0 ? first(r.stdout) : "";
    return { id: "macos", label: v ? `macOS ${v}` : "macOS", claude: "macos", hasSandbox: true, detail: v };
  }
  if (sys.platform !== "linux") return { id: "other", label: sys.platform, claude: sys.platform, hasSandbox: false, detail: "" };
  const version = tryRead(sys, "/proc/version") || "";
  const osr = tryRead(sys, "/etc/os-release") || "";
  const pretty = (/^PRETTY_NAME="?([^"\n]+)"?/m.exec(osr) || [])[1] || "";
  const kernel = tryRead(sys, "/proc/sys/kernel/osrelease") || sys.release || "";
  if (/microsoft/i.test(version) || (sys.env && (sys.env.WSL_DISTRO_NAME || sys.env.WSL_INTEROP))) {
    const wsl2 = /WSL2/i.test(version) || (parseInt(String(kernel).split(".")[0], 10) >= 5);
    return { id: wsl2 ? "wsl2" : "wsl1", label: `${wsl2 ? "WSL2" : "WSL1"}${pretty ? `, ${pretty}` : ""}`, claude: "wsl", hasSandbox: wsl2, detail: kernel };
  }
  return { id: "linux", label: `Linux${pretty ? `, ${pretty}` : ""}`, claude: "linux", hasSandbox: true, detail: kernel };
}

const item = (id, status, title, extra = {}) => ({ id, status, title, ...extra });

/** Can only root change this file? It, what it links to, and every folder above either: root's, and not writable by group or others. */
export function rootOnly(sys, file) {
  for (const start of [file, sys.realPath(file)]) {
    for (let p = start; ; p = path.posix.dirname(p)) {
      const s = sys.stat(p);
      if (!s || s.uid !== 0 || (s.mode & 0o022) !== 0) return false;
      if (p === path.posix.dirname(p)) break;
    }
  }
  return true;
}

/**
 * The copy of bwrap or socat that Claude Code on Linux starts when no managed path names one. From 2.1.346: the first on PATH that
 * only root can change, or else the first on PATH. 2.1.345 and earlier: the first on PATH (put to the binary, README).
 * Returns { path, first }, both null when the PATH has none.
 */
export function findProgram(sys, name) {
  const found = sys.all(name);
  return { path: found.find((p) => rootOnly(sys, p)) || found[0] || null, first: found[0] || null };
}

/** What `check` adds when 2.1.346 and earlier versions start different copies. */
const otherCopy = (p, key) => (p.path !== p.first ? { detail: `Claude Code 2.1.346 and later starts this one, the first on PATH that only root can change. ${p.first} stands before it on PATH, and 2.1.345 and earlier start that one. Managed sandbox.${key} names a copy outright.` } : {});

/** The version line a program prints, or "". */
function versionOf(sys, file, args) {
  const r = sys.exec(file, args, { timeout: 8000 });
  return r.error ? "" : first(r.stdout || r.stderr);
}

/** What a failed bubblewrap run says, in words, with the fix. Returns { kind, text, fix, issue? } for an error text. */
export function explainBwrapError(text, { apparmorRestricts = false, userns = {} } = {}) {
  const t = String(text || "");
  if (/execvp .*: No such file or directory/.test(t)) {
    return { kind: "exec", text: "bubblewrap could not start the shell inside the sandbox (execvp: No such file or directory)", fix: "On a merged-usr system (/bin is a link to usr/bin) this happens when only /usr is mounted and the links are not recreated. It is anthropics/claude-code#99680. Run `claude-sandbox-doctor check --live` to see what Claude Code itself does here.", issue: "anthropics/claude-code#99680" };
  }
  if (/setting up uid map: Permission denied|loopback: Failed RTM_NEWADDR|No permissions to create new namespace|Creating new namespace failed|unshare: write failed/.test(t) || (apparmorRestricts && /Permission denied|Operation not permitted/.test(t))) {
    if (apparmorRestricts) return { kind: "apparmor", text: "AppArmor stops bubblewrap from creating a user namespace (kernel.apparmor_restrict_unprivileged_userns is 1 and there is no profile for bwrap)", fix: "Add an AppArmor profile that lets bwrap use user namespaces, as the sandboxing page of the Claude Code docs shows (/etc/apparmor.d/bwrap with `userns,`), then run `sudo systemctl reload apparmor`." };
    if (userns.clone === "0") return { kind: "userns-off", text: "user namespaces are switched off for unprivileged users (kernel.unprivileged_userns_clone is 0)", fix: "Run `sudo sysctl -w kernel.unprivileged_userns_clone=1`, and write it in /etc/sysctl.d to keep it." };
    if (userns.max === "0") return { kind: "userns-off", text: "the kernel allows no user namespaces (user.max_user_namespaces is 0)", fix: "Run `sudo sysctl -w user.max_user_namespaces=15000`, and write it in /etc/sysctl.d to keep it." };
    return { kind: "userns", text: "bubblewrap cannot create the namespaces it needs", fix: "Check that unprivileged user namespaces are allowed (kernel.unprivileged_userns_clone, user.max_user_namespaces, and on Ubuntu 23.10 and later kernel.apparmor_restrict_unprivileged_userns)." };
  }
  if (/Can't mount proc|Can't mount tmpfs|Can't mount devpts|mount .* Operation not permitted/.test(t)) {
    return { kind: "container", text: "bubblewrap cannot mount /proc here, which is what happens in an unprivileged container", fix: "Set sandbox.enableWeakerNestedSandbox to true (the sandbox then bind-mounts the container's /proc; it exposes process information that a fresh mount would hide), or run the container with the privileges bubblewrap needs." };
  }
  return { kind: "other", text: first(t) || "bubblewrap failed without a message", fix: "Run the command shown above by hand to see more." };
}

/** What the nested trial prints when it works. */
export const NESTED_OK = "sandbox-doctor-nested-ok";

/**
 * What a failed nested trial says, in words, with the fixes that were seen to work. The trial is the step Claude Code's seccomp
 * helper (apply-seccomp) takes inside bubblewrap's sandbox: it creates a user namespace of its own there. Where that is refused
 * every command fails before it starts, with "apply-seccomp: write /proc/self/setgroups (nested userns is capability-restricted;
 * caller must provide CAP_SYS_ADMIN): Permission denied". `label` is the AppArmor label the trial read inside the sandbox.
 * Returns { kind, text, fix }.
 */
export function explainNestedError(text, { label = "", apparmorRestricts = false, packagedProfile = false } = {}) {
  if (/unpriv_bwrap/.test(label) || (apparmorRestricts && packagedProfile)) {
    return {
      kind: "unpriv-bwrap",
      text: "Ubuntu's own AppArmor profile for bwrap (bwrap-userns-restrict, from Ubuntu 26.04) takes the capabilities away from every program that bubblewrap starts (they run as bwrap//&unpriv_bwrap), so nothing inside the sandbox can create a user namespace of its own, and Claude Code's seccomp helper needs one",
      fix: "Put the profile of the Claude Code docs in place of Ubuntu's: `sudo ln -s /etc/apparmor.d/bwrap-userns-restrict /etc/apparmor.d/disable/`, `sudo apparmor_parser -R /etc/apparmor.d/bwrap-userns-restrict`, write /etc/apparmor.d/bwrap as the docs show (profile bwrap /usr/bin/bwrap flags=(unconfined) with `userns,`), then `sudo apparmor_parser -r /etc/apparmor.d/bwrap`. Every command then ran on Ubuntu 26.04 with Claude Code 2.1.333. Cost: AppArmor no longer takes the capabilities away from what runs in the sandbox (as on Ubuntu 24.04 with that profile), and any program on the machine can use bwrap to get a user namespace with capabilities. Or, until you reboot: `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` and `sudo apparmor_parser -R /etc/apparmor.d/bwrap-userns-restrict` (it also worked; cost: the restriction is off for every program on the machine; the sysctl alone did not help, nor did the docs' profile written beside Ubuntu's, enableWeakerNestedSandbox, sandbox.allowNestedUserNamespaces or an AppArmor local override of unpriv_bwrap).",
    };
  }
  if (apparmorRestricts) return { kind: "apparmor-nested", text: "AppArmor refuses the user namespace that Claude Code's seccomp helper creates inside the sandbox (kernel.apparmor_restrict_unprivileged_userns is 1)", fix: "Let bwrap and the programs it starts use user namespaces: the profile for /usr/bin/bwrap from the sandboxing page of the Claude Code docs (flags=(unconfined), with `userns,`), then `sudo apparmor_parser -r /etc/apparmor.d/bwrap`; or, until you reboot, `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` (it switches the restriction off for every program)." };
  return { kind: "nested", text: "a program inside the sandbox cannot create a user namespace of its own, which Claude Code's seccomp helper needs (nested user namespaces are refused here)", fix: "Find what refuses a user namespace inside another one: user.max_user_namespaces, a seccomp profile of the container that forbids unshare, or a Linux security module. Run the command shown above by hand to see the error." };
}

/** The sysctl values that bear on user namespaces: { clone, max, apparmor } as strings, or null when the file is not there. */
function userNamespaceSettings(sys) {
  return {
    clone: tryRead(sys, "/proc/sys/kernel/unprivileged_userns_clone"),
    max: tryRead(sys, "/proc/sys/user/max_user_namespaces"),
    apparmor: tryRead(sys, "/proc/sys/kernel/apparmor_restrict_unprivileged_userns"),
  };
}

/** Is this a container? A hint from the files containers leave. */
function containerKind(sys) {
  if (sys.exists("/.dockerenv")) return "docker";
  if (sys.exists("/run/.containerenv")) return "podman";
  const cg = tryRead(sys, "/proc/1/cgroup") || "";
  if (/docker|kubepods|containerd|lxc|libpod/.test(cg)) return "container";
  if (sys.env && sys.env.container) return String(sys.env.container);
  return null;
}

/**
 * The flags of the bubblewrap trial, in groups: the ones Claude Code puts on its own command line, in this order (test/e2e-bwrap
 * records the command line of a real run and holds this list to it): a new session, a process that dies with its parent, no network,
 * the host mounted read-only, a fresh /dev, new process and user namespaces, every capability dropped, a fresh /proc (the
 * container's own /proc when enableWeakerNestedSandbox is on).
 */
export function trialGroups(weaker = false) {
  return [["--new-session"], ["--die-with-parent"], ["--unshare-net"], ["--ro-bind", "/", "/"], ["--dev", "/dev"], ["--unshare-pid"], ["--unshare-user"], ["--cap-drop", "ALL"], weaker ? ["--bind", "/proc", "/proc"] : ["--proc", "/proc"]];
}

/**
 * The checks of this machine.
 *   sys       realSys() or a play-acting machine
 *   settings  { bwrapPath, socatPath, enableWeakerNestedSandbox } from the merged sandbox settings, when they are known
 *   light     only what needs no trial run: the platform, the programs, the sysctls
 * Returns { platform, items, ok, hasSandbox, missing, summary }.
 */
export function checkHost(sys, { settings = {}, light = false } = {}) {
  const platform = detectPlatform(sys);
  const items = [];
  const out = { platform, items, ok: true, hasSandbox: platform.hasSandbox, missing: [], broken: false, summary: "" };
  const push = (it) => { items.push(it); if (it.status === "fail") out.ok = false; return it; };

  if (platform.id === "windows" || platform.id === "wsl1" || platform.id === "other") {
    push(item("platform", "info", platform.label, { detail: platform.detail }));
    push(item("no-sandbox", "ok", platform.id === "wsl1" ? "No Bash sandbox: Claude Code's sandbox needs WSL2, and this is WSL1" : platform.id === "windows" ? "No Bash sandbox on Windows: Claude Code runs Bash commands without one" : `No Bash sandbox is known for ${platform.label}`, {
      detail: platform.id === "windows" ? "The sandbox runs on Linux, WSL2 and macOS. With sandbox.enabled true on Windows, Claude Code 2.1.295 and 2.1.299 printed \"Sandbox disabled\" and ran commands without it; with failIfUnavailable true it refused to start (README: What was verified)." : "The sandbox runs on Linux, WSL2 and macOS.",
      fix: platform.id === "wsl1" ? "Upgrade the distribution to WSL2 (`wsl --set-version <distro> 2`) to get the sandbox." : "To use the sandbox on a Windows machine, run Claude Code inside a WSL2 distribution.",
    }));
    out.summary = "There is no Bash sandbox on this system. Nothing to check.";
    return out;
  }

  if (platform.id === "macos") {
    push(item("platform", "info", platform.label, { detail: `${sys.arch}` }));
    const se = sys.exists("/usr/bin/sandbox-exec") ? "/usr/bin/sandbox-exec" : sys.which("sandbox-exec");
    if (!se) {
      out.missing.push("sandbox-exec");
      push(item("sandbox-exec", "fail", "sandbox-exec is not there", { fix: "Claude Code's macOS sandbox builds on Seatbelt through /usr/bin/sandbox-exec, which ships with macOS. Check that it was not removed." }));
    } else if (light) {
      push(item("sandbox-exec", "ok", `sandbox-exec at ${se}`));
    } else {
      const r = sys.exec(se, ["-p", "(version 1)(allow default)", "/usr/bin/true"], { timeout: 10000 });
      if (r.status === 0) push(item("sandbox-exec", "ok", `Seatbelt works: sandbox-exec ran a command under a profile (${se})`));
      else {
        out.broken = true;
        const msg = first(r.stderr) || r.error || `exit ${r.status}`;
        push(item("sandbox-exec", "fail", `sandbox-exec could not apply a profile: ${msg}`, { fix: /sandbox_apply: Operation not permitted/.test(r.stderr) ? "This process already runs inside a sandbox, and Seatbelt does not nest here. Run claude outside the sandboxed program." : "Run `sandbox-exec -p '(version 1)(allow default)' /usr/bin/true` by hand to see the error." }));
      }
    }
    out.summary = out.ok ? "Seatbelt is there. The sandbox can start on this Mac." : "The sandbox cannot start on this Mac.";
    return out;
  }

  // Linux and WSL2
  push(item("platform", "info", platform.label, { detail: platform.detail ? `kernel ${platform.detail}` : "" }));
  const named = (p) => ({ path: p, first: p });
  const bwFound = settings.bwrapPath && path.isAbsolute(settings.bwrapPath) ? named(sys.exists(settings.bwrapPath) ? settings.bwrapPath : null) : findProgram(sys, "bwrap");
  const soFound = settings.socatPath && path.isAbsolute(settings.socatPath) ? named(sys.exists(settings.socatPath) ? settings.socatPath : null) : findProgram(sys, "socat");
  const bw = bwFound.path;
  const so = soFound.path;
  if (!bw) {
    out.missing.push("bwrap");
    push(item("bwrap", "fail", settings.bwrapPath ? `bubblewrap is not at ${settings.bwrapPath} (sandbox.bwrapPath)` : "bubblewrap (bwrap) is not installed", { fix: "Install it: `sudo apt-get install bubblewrap socat` (Debian, Ubuntu), `sudo dnf install bubblewrap socat` (Fedora)." }));
  } else {
    const v = versionOf(sys, bw, ["--version"]);
    push(item("bwrap", "ok", `${v || "bubblewrap"} at ${bw}`, otherCopy(bwFound, "bwrapPath")));
  }
  if (!so) {
    out.missing.push("socat");
    push(item("socat", "fail", settings.socatPath ? `socat is not at ${settings.socatPath} (sandbox.socatPath)` : "socat is not installed", { fix: "Install it: `sudo apt-get install socat` (Debian, Ubuntu), `sudo dnf install socat` (Fedora)." }));
  } else {
    const r = sys.exec(so, ["-V"], { timeout: 8000 });
    const line = (String(r.stdout).split("\n").find((l) => /^socat version/.test(l)) || first(r.stdout)).replace(/ on .*$/, "");
    push(item("socat", "ok", `${line || "socat"} at ${so}`, otherCopy(soFound, "socatPath")));
  }
  const ns = userNamespaceSettings(sys);
  const nsDetail = [ns.clone !== null ? `kernel.unprivileged_userns_clone=${ns.clone}` : null, ns.max !== null ? `user.max_user_namespaces=${ns.max}` : null, ns.apparmor !== null ? `kernel.apparmor_restrict_unprivileged_userns=${ns.apparmor}` : null].filter(Boolean).join(", ");
  const apparmorRestricts = ns.apparmor === "1";
  const container = containerKind(sys);
  if (container) push(item("container", "info", `running inside a container (${container})`, { detail: settings.enableWeakerNestedSandbox === true ? "sandbox.enableWeakerNestedSandbox is true" : "" }));

  if (!bw || light) {
    push(item("namespaces", light ? "info" : "skip", `user namespaces: ${nsDetail || "no sysctl is readable"}`, { detail: light ? "" : "not tried: bubblewrap is missing" }));
    out.summary = out.ok ? "Bubblewrap and socat are there." : `Missing: ${out.missing.join(", ")}. The sandbox cannot start until they are installed. With sandbox.enabled on, Claude Code then runs commands without it and prints "Sandbox disabled", or refuses to start when sandbox.failIfUnavailable is true.`;
    return out;
  }

  // the mounts and namespaces Claude Code asks bubblewrap for (read from its command line, 2.1.301): the host mounted read-only, a
  // new session, process, user and network namespace, every capability dropped, a fresh /proc (or the container's, when
  // enableWeakerNestedSandbox is on)
  const mountArgs = [...trialGroups(settings.enableWeakerNestedSandbox === true).flat(), "--", "/bin/bash", "-c", "echo sandbox-doctor-ok"];
  const shown = `bwrap ${mountArgs.join(" ")}`;
  const r = sys.exec(bw, mountArgs, { timeout: 15000 });
  let started = false;
  if (r.status === 0 && /sandbox-doctor-ok/.test(r.stdout)) {
    started = true;
    push(item("namespaces", "ok", "bubblewrap starts a shell with a user, process and network namespace and the host mounted read-only", { detail: `${nsDetail || "no sysctl is readable"}; the trial is ${shown}` }));
    const merged = sys.isSymlink("/bin") && /usr/.test(String(sys.readLink("/bin")));
    push(item("merged-usr", "ok", merged ? "/bin is a link to usr/bin (merged-usr), and /bin/bash runs inside the sandbox's mounts" : "/bin/bash runs inside the sandbox's mounts", { detail: merged ? "Claude Code mounts / as a whole, so the links survive; a sandbox that mounted only /usr would fail with \"execvp /bin/bash: No such file or directory\" (anthropics/claude-code#99680)." : "" }));
  } else {
    out.broken = true;
    const text = `${r.stderr}${r.stdout}`.trim();
    const e = explainBwrapError(text, { apparmorRestricts, userns: { clone: ns.clone, max: ns.max } });
    push(item("namespaces", "fail", `bubblewrap cannot start a sandbox: ${first(text) || r.error || `exit ${r.status}`}`, { detail: `${e.text}. ${nsDetail ? `Seen: ${nsDetail}. ` : ""}The trial is ${shown}`, fix: e.fix, issue: e.issue || null }));
    if (e.kind === "exec") push(item("merged-usr", "fail", "/bin/bash does not run inside the mounts (execvp: No such file or directory)", { fix: e.fix, issue: e.issue }));
  }
  const un = sys.which("unshare");
  // what Claude Code's seccomp helper does inside the sandbox (anthropics/claude-code#43454): it creates a user namespace of its
  // own there. The trial is the same bubblewrap command with `unshare -Ur` in it, which makes a user namespace and writes its
  // setgroups, uid_map and gid_map files. (A shell that writes /proc/self/setgroups after unshare -U fails on every machine, because
  // the exec of the shell makes the process undumpable: it fails on Ubuntu 24.04 too, where every command runs, so it says nothing.)
  if (started) {
    if (!un) push(item("nested-userns", "skip", "a user namespace inside the sandbox was not tried", { detail: "unshare is not installed" }));
    else {
      const script = `printf 'apparmor: '; cat /proc/self/attr/current 2>/dev/null || echo none; ${un} -Ur /bin/sh -c 'echo ${NESTED_OK}'`;
      const nestedArgs = [...trialGroups(settings.enableWeakerNestedSandbox === true).flat(), "--", "/bin/sh", "-c", script];
      const n = sys.exec(bw, nestedArgs, { timeout: 15000 });
      const label = (/^apparmor: (.*)$/m.exec(String(n.stdout)) || [])[1] || "";
      const shownTrial = `bwrap ${nestedArgs.slice(0, -1).join(" ")} "${script}"`;
      if (n.status === 0 && String(n.stdout).includes(NESTED_OK)) {
        push(item("nested-userns", "ok", "a program inside the sandbox can create a user namespace of its own (the step Claude Code's seccomp helper takes)", { detail: `${label && label !== "none" ? `AppArmor label inside the sandbox: ${label}; ` : ""}the trial is ${shownTrial}` }));
      } else {
        out.broken = true;
        out.nested = true;
        const text = `${n.stderr}${String(n.stdout).replace(/^apparmor: .*$/m, "")}`.trim();
        const e = explainNestedError(text, { label, apparmorRestricts, packagedProfile: sys.exists("/etc/apparmor.d/bwrap-userns-restrict") });
        push(item("nested-userns", "fail", `bubblewrap starts, but every command would fail in the sandbox: a user namespace cannot be created inside it (${first(text) || n.error || `exit ${n.status}`})`, { detail: `${e.text}. Claude Code then ends every command with "apply-seccomp: write /proc/self/setgroups (nested userns is capability-restricted; caller must provide CAP_SYS_ADMIN): Permission denied" (anthropics/claude-code#43454; Ubuntu 26.04 is issue #4 of this repository). ${label && label !== "none" ? `AppArmor label inside the sandbox: ${label}. ` : ""}${nsDetail ? `Seen: ${nsDetail}. ` : ""}The trial is ${shownTrial}`, fix: e.fix, issue: "anthropics/claude-code#43454" }));
      }
    }
  }
  // the command of anthropics/claude-code#43454 as its reporters ran it: a new user namespace, and a write to /proc/self/setgroups in it
  if (!un) push(item("setgroups", "skip", "writing /proc/self/setgroups in a new user namespace was not tried", { detail: "unshare is not installed" }));
  else {
    const t2 = sys.exec(un, ["-U", "sh", "-c", "echo deny > /proc/self/setgroups"], { timeout: 15000 });
    if (t2.status === 0) push(item("setgroups", "ok", "a new user namespace can write /proc/self/setgroups", { detail: "This is the step that failed in anthropics/claude-code#43454 (apply-seccomp: write /proc/self/setgroups: Permission denied)." }));
    else {
      const why = first(t2.stderr) || `exit ${t2.status}`;
      push(item("setgroups", started ? "info" : "warn", `unshare -U cannot write /proc/self/setgroups here: ${why}`, {
        detail: started
          ? "This is the command of anthropics/claude-code#43454 (54 reactions on 16 October 2026), where Claude Code's apply-seccomp helper fails with \"write /proc/self/setgroups: Permission denied\". Here bubblewrap starts anyway, so the command does not by itself stop the sandbox (it fails on Ubuntu 24.04 too, where every command runs): the nested-userns line is the trial that tells, and --live shows what Claude Code does."
          : "This is the command of anthropics/claude-code#43454, where Claude Code's apply-seccomp helper fails with \"write /proc/self/setgroups: Permission denied\". Bubblewrap fails here too, so user namespaces are restricted on this machine.",
      }));
    }
  }
  out.summary = out.ok ? "The sandbox can start on this machine." : out.nested && out.missing.length === 0 ? "The sandbox starts, but no command can run in it: a user namespace cannot be created inside it, and Claude Code's seccomp helper needs one." : out.missing.length ? `Missing: ${out.missing.join(", ")}.` : "The sandbox cannot start on this machine.";
  return out;
}
