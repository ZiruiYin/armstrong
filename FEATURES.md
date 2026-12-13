# Armstrong features

**Version 0.1.0, in progress.** Nothing works yet. `PLAN.md` has the order of work.

This is the list of what Armstrong does. It is updated in the same commit as every change.

Marks: **works** (tried by a person or a test on that system), **built, not tried**, **planned**.

## Window

| Feature | Windows | Mac |
|---|---|---|
| `armstrong` opens it from any folder, always the same way | planned | planned |
| Only one window; typing the command again brings it forward | planned | planned |
| Comes back with the same projects, tabs and layout | planned | planned |
| Warns before closing if Claude is working | planned | planned |
| Version number at the top right | planned | planned |

## Projects (top bar)

| Feature | Windows | Mac |
|---|---|---|
| A tab for each project folder; + opens the folder picker | planned | planned |
| Gear: starting skills and plugins for new sessions | planned | planned |

## Session tabs and terminal

| Feature | Windows | Mac |
|---|---|---|
| Each tab is a real shell running the real Claude | planned | planned |
| Dots: amber working, blue waiting for you, green finished, hollow not started, grey not running | planned | planned |
| Rename from the tab or the title | planned | planned |
| Leaving Claude leaves a normal prompt | planned | planned |

## Skills and plugins (left panel)

| Feature | Windows | Mac |
|---|---|---|
| Tick boxes for this session only | planned | planned |
| Save Selection restarts the session and keeps the conversation; Undo | planned | planned |
| Add plugin folder | planned | planned |
| Above 20: search, and the most used first | planned | planned |

## Sessions (right panel)

| Feature | Windows | Mac |
|---|---|---|
| The same list as `/resume` | planned | planned |
| Click or drag to open; folders to group | planned | planned |
| Remove, to the Recycle Bin or Trash | planned | planned |
| Will not open a session that is open elsewhere; offers a copy | planned | planned |

## Known limits

- After closing, a half-finished reply, unsent text and other running commands do not come back.
- Claude deletes conversations after 30 days. An older tab offers a new session instead.
- The sessions list reads files that a Claude update could change.

## Changes

- **0.1.0** (in progress): first version.
