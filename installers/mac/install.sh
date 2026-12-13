#!/bin/sh
# Puts Armstrong in Applications and adds the `armstrong` command. Run it again to update.
#   sh installers/mac/install.sh
set -e
here=$(cd "$(dirname "$0")" && pwd)
build="${CARGO_TARGET_DIR:-$HOME/Library/Caches/Armstrong-build}/release/bundle/macos/Armstrong.app"

app="$here/Armstrong.app"            # next to this script, in a download
[ -d "$app" ] || app="$build"        # built here with: npm run build
[ -d "$app" ] || { echo "Armstrong.app was not found. Build it first: npm run build" >&2; exit 1; }

to=/Applications
[ -w "$to" ] || to="$HOME/Applications"
mkdir -p "$to" "$HOME/.local/bin"
rm -rf "$to/Armstrong.app"
ditto "$app" "$to/Armstrong.app"

# `open` starts it apart from this terminal, and brings it forward when it already runs.
printf '#!/bin/sh\nexec open "%s/Armstrong.app"\n' "$to" > "$HOME/.local/bin/armstrong"
chmod +x "$HOME/.local/bin/armstrong"

case ":$PATH:" in
  *":$HOME/.local/bin:"*) echo "Armstrong is installed. Type: armstrong" ;;
  *) echo "Armstrong is installed. To use the armstrong command, add this line to ~/.zprofile and open a new terminal:"
     echo '  export PATH="$HOME/.local/bin:$PATH"' ;;
esac
