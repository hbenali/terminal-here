# SPDX-License-Identifier: GPL-2.0-or-later
# Optional bash hook for the "Terminal Here" GNOME extension.
#
# Only needed when one terminal window or process holds several shells (tabs, splits, or
# Tilix / GNOME Terminal windows, which all share one process): it tells the extension which
# shell has focus. Source it from ~/.bashrc:   . /path/to/terminal-here.bash
#
# The terminal reports focus in/out (ESC[I / ESC[O, xterm mode 1004) only while we ask for it,
# and we ask only at the prompt so that programs never see those characters. A terminal
# running claude, vim, ... therefore cannot report focus; it is tracked through a run-PID
# marker instead.
#
# The hints live in $XDG_RUNTIME_DIR, which only this user can write and which is where the
# extension reads them. Without it the hook stays off: a directory in a shared /tmp could be
# created by another user, with symlinks we would then write through.
#
# Off on the Linux console and inside tmux/screen: their shells are not below a terminal
# window's process, and their focus reports would not be about a window.

# shellcheck disable=SC2174 # only the last directory is created: the runtime dir exists
if [ -n "$PS1" ] && [ -d "${XDG_RUNTIME_DIR:-}" ] && [ -z "${__th_dir:-}" ] &&
   [ -z "${TMUX:-}${STY:-}" ] && [ "${TERM:-dumb}" != dumb ] && [ "$TERM" != linux ] &&
   mkdir -p -m 700 "$XDG_RUNTIME_DIR/terminal-here" 2>/dev/null; then   # -p: another shell may race us
    __th_dir="$XDG_RUNTIME_DIR/terminal-here"
    __th_first=1
    # Reads the focus owner into __th_owner without forking (runs at every prompt).
    __th_read()      { __th_owner=; { read -r __th_owner < "$__th_dir/focus"; } 2>/dev/null; }
    __th_focus_in()  { printf '%s\n' "$$" > "$__th_dir/focus"; }
    __th_focus_out() { __th_read; [ "$__th_owner" = "$$" ] && rm -f "$__th_dir/focus"; }
    __th_run()       { : > "$__th_dir/run-$$"; }          # runs in a subshell, $$ is the shell's pid
    __th_prompt() {
        local status=$?    # handed on to the prompt commands that run after this one
        [ -e "$__th_dir/run-$$" ] && rm -f "$__th_dir/run-$$"   # no fork after an empty command line
        # A new terminal has focus when its first prompt appears, but it may have missed the
        # focus-in report (sent before we asked for them): claim focus then, if nobody alive
        # has it. Later prompts never claim: a background tab finishing a command would
        # steal the hint from a focused tab that runs a full-screen program.
        if [ -n "$__th_first" ]; then
            __th_first=
            __th_read
            if [ -z "$__th_owner" ] || ! kill -0 "$__th_owner" 2>/dev/null; then
                __th_focus_in
            fi
        fi
        printf '\e[?1004h'    # focus reporting on at the prompt only
        return "$status"
    }
    for __th_map in emacs vi-insert vi-command; do
        bind -m "$__th_map" -x '"\e[I": __th_focus_in'
        bind -m "$__th_map" -x '"\e[O": __th_focus_out'
    done
    unset __th_map
    # shellcheck disable=SC2016 # $(__th_run) is expanded by bash each time PS0 is shown
    PS0='\e[?1004l$(__th_run)'"$PS0"
    PROMPT_COMMAND="__th_prompt${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
    # Keep an EXIT trap the user already set: `trap -p` prints it as "trap -- 'CMD' EXIT".
    __th_prev_exit=$(trap -p EXIT)
    __th_prev_exit=${__th_prev_exit#"trap -- "}
    eval "__th_prev_exit=${__th_prev_exit%" EXIT"}"
    trap '__th_focus_out; rm -f "$__th_dir/run-$$"; eval "$__th_prev_exit"' EXIT
fi
