# Armstrong 0.1.0: build plan

How it works is in `SPEC.md`. What works today is in `FEATURES.md`. This file is only the order of work.

## The approach

**One program, built twice.** The same code makes `armstrong.exe` for Windows and `Armstrong.app` for
Mac. Only a small part differs (which shell, which keys, how it installs), and that part sits in one
folder, `src-tauri/src/platform/`. Two separate versions would mean doing every change twice.

**The riskiest thing first.** Step 1 is one real Claude tab inside our window. If that does not feel
right, we find out before building panels around it.

**Both systems from the start.** Every step is checked on Windows and Mac before the next one begins,
so Mac problems do not pile up at the end.

## Steps

A tick means it is built and tried on Windows. The few parts not tried yet are named in `FEATURES.md`.
The Mac column there says what is known about the Mac.

### Step 0. Empty window
- [x] Git repository in `app/`, with the window showing the approved layout and no real sessions yet
- [x] `v0.1.0` at the top right, read from `package.json`, the one place the version is written
- [x] One command each for run, test and build; build files kept out of OneDrive
- [ ] Automatic build and tests on Windows and Mac

**Done when** the window opens on Windows, and the Mac build passes.

### Step 1. One real tab
- [x] PowerShell (Windows) or your normal shell (Mac), with Claude started inside it
- [x] Typing, pasting, images, copying out of full-screen mode, links, mouse, resizing, Chinese input
- [x] Leaving Claude gives a normal prompt; closing the window leaves nothing running

**Done when** you use that one tab next to Windows Terminal and cannot name a difference that bothers you.
**If it fails:** stop and talk. The fallback is a different way of drawing the terminal, not a patch.

### Step 2. Remember
- [x] The `armstrong` command, which behaves the same from any folder
- [x] Session tabs: new, switch, close, and the warning when Claude is working
- [x] Only one Armstrong at a time; typing the command again brings it forward
- [x] Save what is open and bring it back. Only the visible tab starts right away

**Done when** closing, and also killing, Armstrong brings back the same tabs and conversations.

### Step 3. Projects and sessions
- [x] Project tabs and the system's own folder picker
- [x] Right panel with the `/resume` list, folders, and dragging a session into the main area
- [x] Coloured dots, rename, remove to the Recycle Bin (Trash on Mac)
- [x] Refuse to open a session that is already open elsewhere, and offer a copy

**Done when** the list matches `/resume` in three of your projects.

### Step 4. Skills and plugins
- [x] Left panel with tick boxes, search, and most used first
- [x] **Save Selection** and **Undo**. If Claude is working, it waits for the reply to finish
- [x] **Add plugin folder**, for plugins such as Doppelganger
- [x] Starting ticks for each project, behind the gear

**Done when** a change in the middle of a real conversation works and other sessions are untouched.

### Step 5. Ready for every day
- [x] The failure messages in `SPEC.md` section 7
- [x] Icon, and one install command for each system
- [x] `FEATURES.md` checked line by line against the running program, then marked 0.1.0

**Done when** you use it for a day instead of PowerShell.

## How it gets checked

| What | Windows | Mac |
|---|---|---|
| Saving, session list, settings files | Automatic tests | The same tests |
| The window and a tab, with a stand-in for Claude | Automatic | Automatic, on GitHub's Macs |
| Real Claude | On this computer, after every step | **Needs a real Mac with Claude logged in** |
| How it feels | You | **Someone with a Mac** |

This computer cannot build or run the Mac version. GitHub can lend Macs for the automatic part. A
private repository gets $12 of free time a month, about 190 Mac minutes, so Mac builds run once per
step and not on every save.

Until a person tries it on a Mac, `FEATURES.md` will say "built, not tried" in the Mac column.

## Mac installs

Without a paid Apple Developer account, a Mac warns about a downloaded copy, and you have to allow it
once in Privacy & Security. That is fine for our own use. Giving it to other people is a later question.

## After 0.1.0

You ask for a change, and it gets built, tested and written into `FEATURES.md` in the same commit. A
fix makes it 0.1.1, a new feature 0.2.0. The label at the top right follows.
