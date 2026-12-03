# Terminal Here

A GNOME Shell extension that gives GNOME the KDE behaviour of **opening a new terminal in the
directory of the terminal you are in**.

Press <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>T</kbd> (configurable):

- a terminal is focused: a new terminal of the same kind opens in that terminal's working directory;
- anything else is focused: your default terminal opens in your home directory (configurable).

## How it works

The extension owns the shortcut, so it knows which window has focus. For a terminal window it
finds the shells below the window's process in `/proc` and reads the shell's working directory
(`/proc/PID/cwd`). No shell setup is needed when the window holds a single shell. A program in that
shell that opens its own pty (`sudo`, `script`) does not count as a second shell.

When one window or process holds several shells (tabs, splits, or Tilix and GNOME Terminal, which run
all their windows in one process), the extension cannot tell from `/proc` which one is focused. For
those, source the optional hook from `~/.bashrc`:

```sh
. /path/to/shell-integration/terminal-here.bash
```

The hook uses the terminal's focus reporting (xterm mode 1004, supported by VTE terminals, kitty,
WezTerm, foot, Ghostty, Alacritty...) to tell the extension which shell has focus, and a marker file
for terminals running a full-screen program (`claude`, `vim`...) that capture focus events
themselves. It needs `$XDG_RUNTIME_DIR` (set by systemd-logind in every graphical session) and stays
off without it, on the Linux console and inside tmux or screen. Without the hook the extension uses
the fallback directory (home by default) when it cannot tell which shell you are in.

Recognised terminals: Tilix, kitty, Alacritty, WezTerm, foot, Ghostty, GNOME Terminal, Ptyxis,
Console, Konsole, xterm, Terminator, Xfce Terminal, MATE Terminal, urxvt (`terminals.js`). Other
terminals that start in their parent's working directory work too when set as the default terminal.
New terminals are started in a systemd scope of their own, like apps started from the shell.

## Install

Quick install of the latest release for the current user, with curl:

```sh
curl -fsSLo /tmp/terminal-here.zip https://github.com/hbenali/terminal-here/releases/latest/download/terminal-here@hbenali.github.io.shell-extension.zip \
  && gnome-extensions install --force /tmp/terminal-here.zip
```

or with wget:

```sh
wget -qO /tmp/terminal-here.zip https://github.com/hbenali/terminal-here/releases/latest/download/terminal-here@hbenali.github.io.shell-extension.zip \
  && gnome-extensions install --force /tmp/terminal-here.zip
```

Each release also ships a `SHA256SUMS` file next to the zip to check the download against.

From a checkout of this repository:

```sh
make install          # builds dist/*.zip and installs it for the current user
```

Log out and back in once (Wayland only discovers new extensions at login), then
`gnome-extensions enable terminal-here@hbenali.github.io`.

If you already bound <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>T</kbd> as a custom shortcut in Settings,
remove it, or change this extension's shortcut in its preferences.

## Settings

`gnome-extensions prefs terminal-here@hbenali.github.io`: shortcut, default terminal command (empty
means GNOME's terminal setting if that program is installed, else `xdg-terminal-exec` or the first
known terminal installed), fallback directory (an absolute path or `~/...`; empty means home).

## Limitations

- Terminals running in Flatpak, and shells inside a container (toolbox, distrobox), cannot be
  inspected: they open in the fallback directory. A Flatpak terminal whose command is not on `PATH`
  opens a new window of the same app instead.
- Only the outermost shell is followed: a directory changed inside tmux, ssh or `sudo -i` is not.
- With several shells in one window or process and no shell hook, the directory is ambiguous and the
  fallback is used. Only bash is covered by the hook.
- With several terminals each running a full-screen program, the one that started its command most
  recently is chosen.
- Tested in a running GNOME Shell on version 50 only (Fedora 44). Versions 45 to 49 are declared
  because the extension API is the same since GNOME 45; the unit tests pass on their GJS runtimes
  (1.78 to 1.86), but the extension has not been run inside those shells. Reports welcome.
- GNOME 44 and older use the legacy extension API and are not supported.

## Development

```sh
make test     # gjs -m tests/test.js, needs python3 and bash
make e2e      # headless GNOME Shell run with real terminals, needs tilix and ptyxis
make pack
```

GPL-2.0-or-later.
