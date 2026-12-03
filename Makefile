UUID = terminal-here@hbenali.github.io
ZIP  = dist/$(UUID).shell-extension.zip
DEST = $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

.PHONY: test e2e pack install uninstall
test:
	gjs -m tests/test.js

# Headless GNOME Shell end-to-end run; needs gnome-shell, tilix and ptyxis installed.
e2e:
	tests/e2e.sh

# Built with zip: `gnome-extensions pack` crashes on some setups. The store compiles the
# schema itself, so gschemas.compiled is not shipped.
# Files shipped, listed so that stray files (editor backups, .orig) never end up in the zip.
FILES = metadata.json extension.js prefs.js procinfo.js terminals.js \
        schemas/org.gnome.shell.extensions.terminal-here.gschema.xml

pack:
	mkdir -p dist && rm -f $(ZIP)
	cd $(UUID) && zip -q ../$(ZIP) $(FILES)
	@unzip -l $(ZIP)

install: pack
	rm -rf $(DEST) && mkdir -p $(DEST) && unzip -qo $(ZIP) -d $(DEST)
	glib-compile-schemas $(DEST)/schemas
	@echo "Log out and back in (Wayland), then: gnome-extensions enable $(UUID)"

uninstall:
	rm -rf $(DEST)
