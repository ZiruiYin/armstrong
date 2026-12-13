# Armstrong features

**Version 0.1.0.** Works on Windows. The Mac version is written but has not been built yet.

This is the list of what Armstrong does. It is updated in the same commit as every change.

Marks: **works** (tried by a person or a test on that system), **built, not tried**, **not built yet**.

## Window

| Feature | Windows | Mac |
|---|---|---|
| `armstrong` opens it from any folder, always the same way | works | not built yet |
| Only one window | works | not built yet |
| Typing the command again brings that window forward | built, not tried | not built yet |
| Comes back with the same projects, tabs and layout, also after a crash | works | not built yet |
| Warns before closing if Claude is working | works | not built yet |
| Version number at the top right | works | not built yet |
| Text size: Ctrl (Cmd on Mac) with +, - or 0 | works | not built yet |

## Projects (top bar)

| Feature | Windows | Mac |
|---|---|---|
| A tab for each project folder | works | not built yet |
| + opens the system's folder picker | built, not tried | not built yet |
| Gear: starting skills and plugins for new sessions | works | not built yet |
| A moved folder keeps its tab, and offers Find folder or Remove project | works | not built yet |

## Session tabs and terminal

| Feature | Windows | Mac |
|---|---|---|
| Each tab is a real shell running the real Claude | works | not built yet |
| Dots: amber working, blue waiting for you, green finished, hollow not started, grey not running | works | not built yet |
| Rename from the tab or the title | works | not built yet |
| Leaving Claude leaves a normal prompt; Start Claude brings it back | works | not built yet |
| Shift+Enter makes a new line | works | not built yet |
| Drag over text in Claude to copy it; pasting several lines does not send them | works | not built yet |
| Pasting a picture | built, not tried | not built yet |
| Typing Chinese with an input method | built, not tried | not built yet |

## Skills and plugins (left panel)

| Feature | Windows | Mac |
|---|---|---|
| Tick boxes for this session only | works | not built yet |
| Save Selection restarts the session and keeps the conversation; Undo | works | not built yet |
| It waits while Claude works, and asks first if you have unsent text | works | not built yet |
| A plugin from a folder gets a tick box | works | not built yet |
| Add plugin folder opens the system's folder picker | built, not tried | not built yet |
| Above 20: search, and the most used first | works | not built yet |

## Sessions (right panel)

| Feature | Windows | Mac |
|---|---|---|
| The same list as `/resume`, also when the project folder is a link | works | not built yet |
| Click or drag to open; folders to group | works | not built yet |
| Remove, to the Recycle Bin or Trash | works | not built yet |
| Will not open a session that is open elsewhere; offers a copy | works | not built yet |

## Known limits

- After closing, a half-finished reply, unsent text and other running commands do not come back.
- Claude deletes conversations after 30 days. An older tab offers a new session instead.
- The sessions list reads files that a Claude update could change.

## Changes

- **0.1.0**: first version.
