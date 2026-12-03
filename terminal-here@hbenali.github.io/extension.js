// SPDX-License-Identifier: GPL-2.0-or-later
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GnomeDesktop from 'gi://GnomeDesktop';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {findTerminal, findByCommand, defaultCommand} from './terminals.js';
import {snapshot, shellsUnder, cwdOf, isDirectory, readHints, chooseShell, isCancelled, expandHome}
    from './procinfo.js';

// A stuck file system call (a shell sitting in a hung network mount) must not leave the
// shortcut dead: after this long the attempt is abandoned and the shortcut works again.
const RUN_TIMEOUT_S = 3;
// Abandoned attempts may still hold GIO worker threads (a blocked syscall ignores cancellation);
// past this many, the shortcut waits for them instead of piling up more.
const MAX_STALE_RUNS = 3;

const SYSTEM_TERMINAL_SCHEMA = 'org.gnome.desktop.default-applications.terminal';

/** The terminal set in GNOME's (deprecated) setting, or '' (a missing schema would abort the shell). */
function systemTerminal() {
    const schema = Gio.SettingsSchemaSource.get_default()?.lookup(SYSTEM_TERMINAL_SCHEMA, true);
    return schema ? new Gio.Settings({settings_schema: schema}).get_string('exec').trim() : '';
}

/**
 * Start argv in cwd the way GNOME Shell starts apps (misc/util.js trySpawn): the session's launch
 * environment and a systemd scope of its own, so the terminal is not part of gnome-shell's
 * cgroup and survives a shell restart. Throws a GLib.Error if argv cannot be started.
 */
function spawn(argv, cwd) {
    const env = global.create_app_launch_context(0, -1).get_environment();
    const flags = GLib.SpawnFlags.SEARCH_PATH | GLib.SpawnFlags.DO_NOT_REAP_CHILD;
    let pid;
    if (Shell.util_spawn_async) {
        pid = Shell.util_spawn_async(cwd, argv, env, flags);
    } else {   // older shells without Shell.util_spawn_async
        [, pid] = GLib.spawn_async(cwd, argv, env, flags, () => {
            try {
                global.context.restore_rlimit_nofile();
            } catch {}
        });
    }
    GnomeDesktop.start_systemd_scope(argv[0], pid, null, null, null, () => {});
    // Reap the child when it exits; the source ends with it.
    GLib.child_watch_add(GLib.PRIORITY_DEFAULT, pid, () => {});
}

export default class TerminalHere extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._run = null;
        this._staleRuns ??= 0;   // kept across disable/enable: those threads are still busy
        Main.wm.addKeybinding('shortcut', this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL, () => this._open());
    }

    disable() {
        Main.wm.removeKeybinding('shortcut');
        // A run still pending may hold a blocked GIO thread: count it like a timed-out one.
        if (this._run) {
            this._run.stale = true;
            this._staleRuns++;
        }
        this._endRun();
        this._settings = null;
    }

    _open() {
        if (this._run || this._staleRuns >= MAX_STALE_RUNS)
            return;
        const run = {cancellable: new Gio.Cancellable(), timeout: 0, stale: false};
        this._run = run;
        run.timeout = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, RUN_TIMEOUT_S, () => {
            run.timeout = 0;
            if (this._run === run) {
                run.stale = true;
                this._staleRuns++;
                this._endRun();
            }
            return GLib.SOURCE_REMOVE;
        });
        this._openAsync(run.cancellable)
            .catch(e => {
                if (!isCancelled(e))
                    console.error(`terminal-here: ${e.message}\n${e.stack}`);
            })
            .finally(() => {
                if (run.stale)
                    this._staleRuns--;
                // A run that timed out or outlived disable() must not end a newer one.
                if (this._run === run)
                    this._endRun();
            });
    }

    /** Cancel the current attempt, if any, and accept the shortcut again. */
    _endRun() {
        const run = this._run;
        if (!run)
            return;
        this._run = null;
        run.cancellable.cancel();
        if (run.timeout)
            GLib.source_remove(run.timeout);
        run.timeout = 0;
    }

    async _openAsync(cancellable) {
        // Everything that depends on the focus or on settings is read before the first await.
        const win = global.display.focus_window;
        const app = win ? Shell.WindowTracker.get_default().get_window_app(win) : null;
        const terminal = win ? findTerminal(app?.get_id(), win.get_wm_class()) : null;
        const pid = win ? win.get_pid() : 0;
        const fallback = expandHome(this._settings.get_string('fallback-directory').trim(), GLib.get_home_dir());
        const defaultTerminal = this._settings.get_string('default-terminal').trim();

        if (terminal) {
            const dir = (pid > 0 ? await this._directoryOf(pid, cancellable) : null) ??
                await this._fallbackDirectory(fallback, cancellable);
            if (cancellable.is_cancelled())
                return;
            this._launch([terminal.cmd, ...terminal.args(dir)], dir, app);
        } else {
            const dir = await this._fallbackDirectory(fallback, cancellable);
            if (cancellable.is_cancelled())
                return;
            this._openDefault(defaultTerminal, dir);
        }
    }

    /** Working directory of the shell behind the window, or null if it can't be told. */
    async _directoryOf(pid, cancellable) {
        const shells = shellsUnder(await snapshot(cancellable), pid);
        const shell = chooseShell(shells, await readHints(undefined, cancellable));
        const dir = shell === null ? null : await cwdOf(shell, cancellable);
        return await isDirectory(dir, cancellable) ? dir : null;
    }

    async _fallbackDirectory(configured, cancellable) {
        // A relative path would resolve against the shell's own working directory.
        return GLib.path_is_absolute(configured) && await isDirectory(configured, cancellable)
            ? configured : GLib.get_home_dir();
    }

    _openDefault(configured, dir) {
        const command = configured ||
            defaultCommand(systemTerminal(), cmd => GLib.find_program_in_path(cmd) !== null);
        if (!command) {
            Main.notifyError('Terminal Here', 'No terminal found: set one in the extension\'s preferences.');
            return;
        }

        let argv;
        try {
            [, argv] = GLib.shell_parse_argv(command);
        } catch (e) {
            Main.notifyError('Terminal Here', `Cannot parse the terminal command "${command}": ${e.message}`);
            return;
        }
        const known = findByCommand(argv[0]);
        if (known && argv.length === 1)
            argv = [argv[0], ...known.args(dir)];
        this._launch(argv, dir);
    }

    /**
     * Start argv in cwd. If that fails and the focused terminal's app is known (a Flatpak
     * terminal has no command on PATH), open a new window of the app instead, in its own
     * default directory.
     */
    _launch(argv, cwd, app = null) {
        try {
            spawn(argv, cwd);
        } catch (e) {
            if (app) {
                app.open_new_window(-1);
                return;
            }
            Main.notifyError('Terminal Here', `Could not start ${argv[0]}: ${e.message}`);
        }
    }
}
