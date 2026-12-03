// SPDX-License-Identifier: GPL-2.0-or-later
// Run: gjs -m tests/test.js   (needs python3, used to create a pty)
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import {parseStat, snapshot, descendants, shellsUnder, cwdOf, isDirectory, readHints, chooseShell, isCancelled,
    expandHome}
    from '../terminal-here@hbenali.github.io/procinfo.js';
import {findTerminal, findByCommand, defaultCommand} from '../terminal-here@hbenali.github.io/terminals.js';

let failed = 0;
function eq(name, got, want) {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    print(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
    if (!ok) failed++;
}

// --- parseStat: command names with spaces and parentheses
eq('parseStat plain', parseStat('42 (bash) S 41 42 42 34816 42 4194304 1 0'), {pid: 42, ppid: 41, sid: 42, tty: 34816});
eq('parseStat odd comm', parseStat('7 (a) b (c) S 6 7 7 0 -1 0'), {pid: 7, ppid: 6, sid: 7, tty: 0});
eq('parseStat garbage', parseStat('nonsense'), null);

// --- terminals
eq('Tilix by app id', findTerminal('com.gexperts.Tilix.desktop', 'x')?.cmd, 'tilix');
eq('kitty by wm class', findTerminal(null, 'kitty')?.cmd, 'kitty');
eq('Alacritty case-insensitive', findTerminal('alacritty', null)?.cmd, 'alacritty');
eq('unknown app', findTerminal('org.mozilla.firefox', 'firefox'), null);
eq('by command path', findByCommand('/usr/bin/tilix')?.cmd, 'tilix');
eq('urxvt by wm class', findTerminal(null, 'URxvt')?.args('/tmp'), ['-cd', '/tmp']);
eq('GNOME setting used when installed', defaultCommand(' tilix -x ', c => c === 'tilix'), 'tilix -x');
eq('GNOME setting with a quoted path', defaultCommand('"/opt/My Term/term" -x', c => c === '/opt/My Term/term'),
    '"/opt/My Term/term" -x');
eq('GNOME setting unparsable', defaultCommand('"unterminated', c => c === 'kitty'), 'kitty');
eq('GNOME setting skipped when missing', defaultCommand('xdg-terminal-exec', c => c === 'kitty'), 'kitty');
eq('fallback prefers xdg-terminal-exec', defaultCommand('', () => true), 'xdg-terminal-exec');
eq('fallback: GNOME terminal first', defaultCommand('', c => c === 'kitty' || c === 'ptyxis'), 'ptyxis');
eq('fallback: nothing installed', defaultCommand(null, () => false), null);
eq('tilix args', findTerminal('com.gexperts.Tilix').args('/tmp'), ['-w', '/tmp']);

// --- chooseShell
const hints = (focus, running = []) => ({focus, running: running.map((pid, i) => ({pid, mtime: 100 - i}))});
eq('one shell wins', chooseShell([5], hints(null)), 5);
eq('no shell', chooseShell([], hints(5)), null);
eq('focus hint', chooseShell([5, 6], hints(6, [5])), 6);
eq('focus hint from other terminal ignored', chooseShell([5, 6], hints(9, [5])), 5);
eq('newest running command', chooseShell([5, 6, 7], hints(null, [9, 7, 5])), 7);
eq('ambiguous -> null', chooseShell([5, 6], hints(null)), null);

// --- descendants on a synthetic table
const t = new Map([[1, {pid: 1, ppid: 0}], [2, {pid: 2, ppid: 1}], [3, {pid: 3, ppid: 2}], [4, {pid: 4, ppid: 1}]]);
eq('descendants', descendants(t, 2).sort(), [2, 3]);

// --- real process tree: python (the "window") -> shell (session leader on a pty), which runs a
// program that opens its own pty (sudo, script...) -> nested session leader that must be ignored.
const dir = GLib.dir_make_tmp('terminal-here-test-XXXXXX');
const sub = GLib.build_filenamev([dir, 'a b']);   // space on purpose
GLib.mkdir_with_parents(sub, 0o755);
const proc = Gio.Subprocess.new(
    ['python3', '-I', '-c', `import os, pty, sys
pid, fd = pty.fork()
if pid == 0:
    os.chdir(sys.argv[1])
    inner, fd2 = pty.fork()
    if inner == 0:
        os.chdir('/')
        os.execvp('sleep', ['sleep', '30'])
    os.waitpid(inner, 0)
    os._exit(0)
os.waitpid(pid, 0)`, sub],
    Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
const root = parseInt(proc.get_identifier(), 10);
let snap = await snapshot();
for (let i = 0; i < 100 && descendants(snap, root).length < 3; i++) {   // wait for the tree, 5 s max
    GLib.usleep(50000);
    snap = await snapshot();
}
eq('process tree is up', descendants(snap, root).length, 3);
const shells = shellsUnder(snap, root);
eq('one shell under the window process, nested pty ignored', shells.length, 1);
eq('shell cwd follows cd (path with space)', await cwdOf(shells[0]), sub);
eq('cwd of a missing pid', await cwdOf(999999), null);
eq('window process itself is not a shell', shells.includes(root), false);
proc.force_exit();

// --- hints from a directory
const hd = GLib.build_filenamev([dir, 'hints']);
GLib.mkdir_with_parents(hd, 0o755);
GLib.file_set_contents(`${hd}/focus`, '1234\n');
GLib.file_set_contents(`${hd}/run-10`, '');
GLib.usleep(20000);
GLib.file_set_contents(`${hd}/run-11`, '');
const h = await readHints(hd);
eq('focus hint read', h.focus, 1234);
eq('running hints newest first', h.running.map(r => r.pid), [11, 10]);
eq('missing hint dir', await readHints(`${dir}/nope`), {focus: null, running: []});

// --- isDirectory
eq('isDirectory on a directory', await isDirectory(sub), true);
eq('isDirectory on a file', await isDirectory(`${hd}/focus`), false);
eq('isDirectory on a missing path', await isDirectory(`${dir}/nope`), false);
eq('isDirectory on empty', await isDirectory(''), false);

// --- cancellation must propagate, not be swallowed
const cancelled = new Gio.Cancellable();
cancelled.cancel();
let threw = null;
try { await snapshot(cancelled); } catch (e) { threw = isCancelled(e); }
eq('snapshot rejects when cancelled', threw, true);
threw = null;
try { await readHints(hd, cancelled); } catch (e) { threw = isCancelled(e); }
eq('readHints rejects when cancelled', threw, true);

// --- speed: a full scan must not take noticeable time
const t0 = GLib.get_monotonic_time();
const big = await snapshot();
const ms = (GLib.get_monotonic_time() - t0) / 1000;
print(`info scan of ${big.size} processes took ${ms.toFixed(0)} ms`);
eq('scan finishes in under 1s', ms < 1000, true);

// --- expandHome: "~" in the fallback directory setting
eq('expandHome tilde', expandHome('~', '/home/u'), '/home/u');
eq('expandHome tilde slash', expandHome('~/src/x', '/home/u'), '/home/u/src/x');
eq('expandHome absolute', expandHome('/srv', '/home/u'), '/srv');
eq('expandHome other user untouched', expandHome('~bob/x', '/home/u'), '~bob/x');
eq('expandHome empty', expandHome('', '/home/u'), '');

// --- shell hook: runs only with a private runtime dir, and only once per shell
const hook = GLib.build_filenamev([GLib.get_current_dir(), 'shell-integration', 'terminal-here.bash']);
function bash(script, env) {
    const launcher = new Gio.SubprocessLauncher({
        flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
    });
    for (const v of ['XDG_RUNTIME_DIR', 'VTE_VERSION', 'TMUX', 'STY'])
        launcher.unsetenv(v);
    launcher.setenv('TERM', 'xterm-256color', true);
    for (const [k, v] of Object.entries(env))
        launcher.setenv(k, v, true);
    const p = launcher.spawnv(['bash', '--norc', '--noprofile', '-i', '-c', script]);
    const [, out] = p.communicate_utf8(null, null);
    return out.trim();
}
const rt = GLib.build_filenamev([dir, 'runtime']);
GLib.mkdir_with_parents(rt, 0o700);
eq('hook inactive without XDG_RUNTIME_DIR (no shared /tmp dir)',
    bash(`. '${hook}' 2>/dev/null; declare -F __th_prompt >/dev/null && echo on || echo off`,
        {VTE_VERSION: '7000'}), 'off');
eq('hook writes the focus hint at the prompt',
    bash(`. '${hook}' 2>/dev/null; __th_prompt >/dev/null; [ "$(cat "$XDG_RUNTIME_DIR/terminal-here/focus")" = "$$" ] && echo ok`,
        {VTE_VERSION: '7000', XDG_RUNTIME_DIR: rt}), 'ok');
eq('hook sourced twice installs itself once',
    bash(`. '${hook}' 2>/dev/null; . '${hook}' 2>/dev/null; printf '%s|%s' "$PROMPT_COMMAND" "$PS0"`,
        {VTE_VERSION: '7000', XDG_RUNTIME_DIR: rt}), '__th_prompt|\\e[?1004l$(__th_run)');
eq('hook keeps $? for the prompt commands after it',
    bash(`. '${hook}' 2>/dev/null; false; __th_prompt >/dev/null; echo "after=$?"`,
        {VTE_VERSION: '7000', XDG_RUNTIME_DIR: rt}), 'after=1');
eq('hook: a later prompt does not claim focus (background tab finishing a command)',
    bash(`. '${hook}' 2>/dev/null; __th_prompt >/dev/null; rm -f "$__th_dir/focus"; __th_prompt >/dev/null
          [ -e "$__th_dir/focus" ] && echo claimed || echo kept`,
        {VTE_VERSION: '7000', XDG_RUNTIME_DIR: rt}), 'kept');
eq('hook active in non-VTE terminals with tabs (kitty, WezTerm...)',
    bash(`. '${hook}' 2>/dev/null; declare -F __th_prompt >/dev/null && echo on || echo off`,
        {TERM: 'xterm-kitty', XDG_RUNTIME_DIR: rt}), 'on');
eq('hook off on the Linux console',
    bash(`. '${hook}' 2>/dev/null; declare -F __th_prompt >/dev/null && echo on || echo off`,
        {TERM: 'linux', XDG_RUNTIME_DIR: rt}), 'off');
eq('hook off inside tmux',
    bash(`. '${hook}' 2>/dev/null; declare -F __th_prompt >/dev/null && echo on || echo off`,
        {TERM: 'tmux-256color', TMUX: '/tmp/x,1,0', XDG_RUNTIME_DIR: rt}), 'off');
eq('hook keeps an existing EXIT trap',
    bash(`trap 'echo bye' EXIT; . '${hook}' 2>/dev/null`,
        {VTE_VERSION: '7000', XDG_RUNTIME_DIR: rt}), 'bye');

GLib.spawn_command_line_sync(`rm -rf "${dir}"`);
print(failed ? `\n${failed} FAILED` : '\nall passed');
imports.system.exit(failed ? 1 : 0);
