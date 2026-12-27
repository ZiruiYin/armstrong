# Armstrong

Armstrong is an app that lets you jump straight into your projects, organize and manage Claude Code sessions, and
browse and select the plugins, MCP servers and skills each session needs.

It has [other features](FEATURES.md) too, such as Recite mode: think out loud and ramble as much as you want, and
Armstrong organizes your thoughts into a coherent prompt.

## Install on Windows

**Prerequisites:** Windows 11, and [Claude Code](https://claude.com/claude-code) installed and logged in.

1. In PowerShell, run:

   ```powershell
   irm https://github.com/ZiruiYin/armstrong/releases/latest/download/Armstrong-windows.zip -OutFile Armstrong-windows.zip
   Expand-Archive Armstrong-windows.zip -Force
   powershell -ExecutionPolicy Bypass -File Armstrong-windows\install.ps1
   ```

2. Open a new PowerShell and type `armstrong`.

## Install on a Mac

**Prerequisites:** macOS 12 or later, and [Claude Code](https://claude.com/claude-code) installed and logged in.

1. In Terminal, run:

   ```sh
   curl -LO https://github.com/ZiruiYin/armstrong/releases/latest/download/Armstrong-mac.zip
   unzip -o Armstrong-mac.zip
   sh Armstrong-mac/install.sh
   ```

2. If it prints an `export PATH` line, add that line to `~/.zprofile`.
3. Open a new terminal and type `armstrong`.

Linux is not supported yet.

## License

[MIT](LICENSE)
