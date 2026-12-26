# Armstrong

A window for your Claude Code sessions. Type `armstrong`: your projects and tabs are as you left them.
Every tab is a real PowerShell (or your Mac's shell) running the real Claude.

- `FEATURES.md`: what it does, and what changed
- `SPEC.md`: how it works
- `PLAN.md`: the order it was built in

It needs [Claude Code](https://claude.com/claude-code), installed and logged in.

## Two builds, one program

Nearly everything is shared. What belongs to one system sits apart:

| | Windows | Mac |
|---|---|---|
| Code | `src-tauri/src/platform/windows.rs` | `src-tauri/src/platform/macos.rs` |
| Build settings | `src-tauri/tauri.windows.conf.json` | `src-tauri/tauri.macos.conf.json` |
| Install | `installers/windows/install.ps1` | `installers/mac/install.sh` |
| Automatic build | `.github/workflows/windows.yml` | `.github/workflows/mac.yml` |
| Download | `Armstrong-windows.zip` | `Armstrong-mac.zip` |

## Build it yourself

You need Node 22 or later and Rust. Windows also needs the C++ Build Tools, and a Mac needs Xcode's
command line tools. Each system can only build its own version.

| | |
|---|---|
| `npm install` | Once |
| `npm run dev` | Run it while changing it |
| `npm run build` | Build it |
| `npm test` | Check everything that needs no window |
| `npm run test:app` | Open the built program with a stand-in for Claude and check every feature |
| `npm run test:words` | For a new version of Claude: does Reading still say the same as its terminal? |

Then install it:

```
powershell -ExecutionPolicy Bypass -File installers\windows\install.ps1    # Windows
sh installers/mac/install.sh                                               # Mac
```

In a PowerShell that refuses to run `npm`, type `npm.cmd` instead.

A downloaded Mac version is not signed with a paid Apple account. The first time, macOS asks you to allow
it in System Settings, Privacy & Security.
