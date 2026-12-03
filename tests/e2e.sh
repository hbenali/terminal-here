#!/bin/bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Headless GNOME Shell end-to-end test (`make e2e`). Installs the working tree into a throwaway
# XDG_DATA_HOME, starts a headless shell with Eval enabled (--unsafe-mode, private session bus),
# opens real terminals in known directories, triggers the extension's handler and checks where
# the new shells start. Needs gnome-shell (45+), tilix and ptyxis. Nothing touches the
# running session: every XDG directory and the D-Bus session are private to the run.
set -u
REPO=$(cd "$(dirname "$0")/.." && pwd)
UUID=terminal-here@hbenali.github.io
E2E=$(mktemp -d "${TMPDIR:-/tmp}/th-e2e-XXXXXX")
export E2E UUID
export XDG_DATA_HOME=$E2E/data XDG_CONFIG_HOME=$E2E/config XDG_CACHE_HOME=$E2E/cache XDG_STATE_HOME=$E2E/state
export XDG_RUNTIME_DIR=$E2E/run
mkdir -p "$XDG_DATA_HOME/gnome-shell/extensions/$UUID" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME" "$XDG_STATE_HOME"
mkdir -m 700 "$XDG_RUNTIME_DIR"
cp -r "$REPO/$UUID/." "$XDG_DATA_HOME/gnome-shell/extensions/$UUID/"
glib-compile-schemas "$XDG_DATA_HOME/gnome-shell/extensions/$UUID/schemas"
mkdir -p "$E2E/tilix dir" "$E2E/ptyxis dir" "$E2E/default dir"
unset WAYLAND_DISPLAY DISPLAY

cat > "$E2E/inner.sh" <<'EOF'
set -u
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.shell enabled-extensions "['$UUID']"
gsettings set org.gnome.shell welcome-dialog-last-shown-version '999'
gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800 --unsafe-mode > "$E2E/shell.log" 2>&1 &
SHELL_PID=$!
for i in $(seq 50); do [ -S "$XDG_RUNTIME_DIR/wayland-0" ] && break; sleep 0.2; done
sleep 3
export WAYLAND_DISPLAY=wayland-0
FAIL=0
ev() { gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell --method org.gnome.Shell.Eval "$1"; }
ext="Main.extensionManager.lookup('$UUID')"
check() { if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1: got '$2' want '$3'"; FAIL=1; fi; }
# interactive shells (with a tty) whose cwd is $1
shells_in() { local n=0 p; for p in $(pgrep -u "$(id -u)" -x bash); do
    [ "$(readlink /proc/$p/cwd)" = "$1" ] && [ "$(readlink /proc/$p/fd/0)" != /dev/null ] && n=$((n+1)); done; echo $n; }
focus_wm() { ev "(() => { const w = global.get_window_actors().map(a => a.meta_window).filter(w => w.get_wm_class() === '$1').pop(); w.activate(global.get_current_time()); return global.display.focus_window.get_wm_class(); })()"; }
windows() { ev "global.get_window_actors().length" | sed "s/.*'\(.*\)'.*/\1/"; }

check "extension active" "$(ev "$ext?.state")" "(true, '1')"

(cd "$E2E/tilix dir" && tilix --new-process >/dev/null 2>&1 &)
sleep 4
check "tilix focused" "$(focus_wm tilix)" "(true, '\"tilix\"')"
before=$(shells_in "$E2E/tilix dir")
ev "$ext.stateObj._open()" >/dev/null; sleep 4
check "tilix: new shell in the focused terminal's directory" "$(shells_in "$E2E/tilix dir")" "$((before + 1))"
check "run released after success" "$(ev "$ext.stateObj._run === null")" "(true, 'true')"

(cd /tmp && ptyxis --new-window --working-directory "$E2E/ptyxis dir" >/dev/null 2>&1 &)
sleep 4
check "ptyxis focused" "$(focus_wm org.gnome.Ptyxis)" "(true, '\"org.gnome.Ptyxis\"')"
# Ptyxis' agent starts no shell in this headless session: only check a window opens.
w=$(windows)
ev "$ext.stateObj._open()" >/dev/null; sleep 4
check "ptyxis: a new window opens" "$(windows)" "$((w + 1))"

w=$(windows)
ev "$ext.stateObj._openDefault('', '$E2E/default dir')" >/dev/null; sleep 4
check "no terminal configured: an installed terminal opens" "$(windows)" "$((w + 1))"

ev "Main.extensionManager.disableExtension('$UUID')" >/dev/null; sleep 1
ev "Main.extensionManager.enableExtension('$UUID')" >/dev/null; sleep 1
focus_wm tilix >/dev/null
before=$(shells_in "$E2E/tilix dir")
ev "$ext.stateObj._open()" >/dev/null; sleep 4
check "after disable/enable the shortcut still works" "$(shells_in "$E2E/tilix dir")" "$((before + 1))"

# disable() during a run: nothing may be launched afterwards
w=$(windows)
ev "$ext.stateObj._open(); Main.extensionManager.disableExtension('$UUID')" >/dev/null; sleep 4
check "disable during a run launches nothing" "$(windows)" "$w"
ev "Main.extensionManager.enableExtension('$UUID')" >/dev/null; sleep 1

errors=$(grep -E 'JS ERROR|terminal-here|Terminal Here' "$E2E/shell.log" | head -10)
check "no JS errors in the shell log" "$errors" ""

gnome-extensions prefs "$UUID" >/dev/null 2>&1; sleep 4
check "preferences window opens" \
    "$(ev "global.get_window_actors().some(a => /Terminal Here/.test(a.meta_window.get_title() ?? ''))")" "(true, 'true')"
pkill -P $SHELL_PID 2>/dev/null; kill $SHELL_PID; wait $SHELL_PID 2>/dev/null
exit $FAIL
EOF
timeout 120 dbus-run-session -- bash "$E2E/inner.sh" 2>/dev/null | grep -E '^(PASS|FAIL)'
rc=${PIPESTATUS[0]}
pkill -f "$E2E" 2>/dev/null
rm -rf "$E2E"
exit "$rc"
