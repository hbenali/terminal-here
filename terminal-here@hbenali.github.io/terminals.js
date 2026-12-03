// SPDX-License-Identifier: GPL-2.0-or-later
// Known terminals: how to recognise their windows and how to start one in a directory.
// `ids` are matched (case-insensitively) against the window's app id and WM class.
// A terminal that is not listed here is still started in the right directory by
// setting the launcher's own working directory, which most terminals inherit.

import GLib from 'gi://GLib';

export const TERMINALS = [
    {ids: ['com.gexperts.Tilix', 'tilix'], cmd: 'tilix', args: d => ['-w', d]},
    {ids: ['kitty'], cmd: 'kitty', args: d => ['--directory', d]},
    {ids: ['Alacritty'], cmd: 'alacritty', args: d => ['--working-directory', d]},
    {ids: ['org.wezfurlong.wezterm'], cmd: 'wezterm', args: d => ['start', '--cwd', d]},
    {ids: ['foot', 'footclient'], cmd: 'foot', args: d => ['--working-directory', d]},
    {ids: ['com.mitchellh.ghostty'], cmd: 'ghostty', args: d => [`--working-directory=${d}`]},
    {ids: ['org.gnome.Terminal', 'gnome-terminal-server'], cmd: 'gnome-terminal',
        args: d => [`--working-directory=${d}`]},
    {ids: ['org.gnome.Ptyxis', 'org.gnome.Ptyxis.Devel'], cmd: 'ptyxis', args: d => ['--new-window', '--working-directory', d]},
    {ids: ['org.gnome.Console'], cmd: 'kgx', args: d => ['--working-directory', d]},
    {ids: ['org.kde.konsole'], cmd: 'konsole', args: d => ['--workdir', d]},
    // xterm has no directory option: it starts in the launcher's working directory, which is set.
    {ids: ['xterm', 'XTerm', 'UXTerm'], cmd: 'xterm', args: () => []},
    {ids: ['terminator', 'Terminator'], cmd: 'terminator', args: d => [`--working-directory=${d}`]},
    {ids: ['xfce4-terminal', 'Xfce4-terminal'], cmd: 'xfce4-terminal', args: d => [`--working-directory=${d}`]},
    {ids: ['mate-terminal', 'Mate-terminal'], cmd: 'mate-terminal', args: d => [`--working-directory=${d}`]},
    {ids: ['urxvt', 'URxvt', 'rxvt-unicode'], cmd: 'urxvt', args: d => ['-cd', d]},
];

const norm = s => (s ?? '').replace(/\.desktop$/, '').toLowerCase();

/** Terminal entry for a window, or null if the window is not a known terminal. */
export function findTerminal(appId, wmClass) {
    const wanted = [norm(appId), norm(wmClass)].filter(Boolean);
    return TERMINALS.find(t => t.ids.some(id => wanted.includes(norm(id)))) ?? null;
}

// Tried in this order when neither the extension nor GNOME names a terminal: the freedesktop
// launcher, then GNOME's own terminals, then the others.
const FALLBACK_COMMANDS = [...new Set(['xdg-terminal-exec', 'ptyxis', 'gnome-terminal', 'kgx',
    ...TERMINALS.map(t => t.cmd)])];

/**
 * Terminal command to use when the extension has none configured: GNOME's setting if its
 * program is installed (its default, xdg-terminal-exec, often is not), else the first
 * installed fallback, else null. `isInstalled(cmd)` checks PATH.
 */
export function defaultCommand(system, isInstalled) {
    let program = null;
    try {
        program = GLib.shell_parse_argv(system ?? '')[1][0];   // a quoted path may hold spaces
    } catch {}   // empty or unparsable
    if (program && isInstalled(program))
        return system.trim();
    return FALLBACK_COMMANDS.find(cmd => isInstalled(cmd)) ?? null;
}

/** Terminal entry for a command name such as "tilix" or "/usr/bin/kitty". */
export function findByCommand(command) {
    const base = (command ?? '').split('/').pop();
    return TERMINALS.find(t => t.cmd === base) ?? null;
}
