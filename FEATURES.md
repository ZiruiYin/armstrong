# Armstrong features

**Version 0.8.1.** Works on Windows. On a Mac, 0.8.1 was built and passed the automatic check. Nobody has used it on a
Mac with real Claude.

This is the list of what Armstrong does. It is updated in the same commit as every change.

Marks: **works** (tried on that system), **checked** (the automatic check passed there, with a stand-in for
Claude), **built, not tried**, **not built yet**.

## Window

| Feature | Windows | Mac |
|---|---|---|
| `armstrong` opens it from any folder, always the same way | works | built, not tried |
| More windows: the button next to the gear, or Ctrl+Shift+N (Cmd+N on a Mac). Drag one to another screen or desktop | checked | built, not tried |
| The X of one of several windows closes its projects; they wait under + | checked | built, not tried |
| Close all windows: a button when there is more than one, or Ctrl+Shift+Q (Cmd+Q on a Mac). They all come back next time | checked | built, not tried |
| A window comes back on the virtual desktop it was on | works | not possible |
| Typing the command again brings a window forward: one you can already see, or the one you used last | built, not tried | built, not tried |
| Comes back with the same projects, tabs and layout, also after a crash | works | checked |
| Warns before closing if Claude is working, about the sessions that would stop | works | checked |
| Version number at the top right | works | checked |
| Gear at the top right, next to the version: Settings | works | checked |
| Text size: Ctrl (Cmd on Mac) with +, - or 0 | works | built, not tried |
| A flat look: the open project and tab are black, gold is what to press next, on is a full moon and off a thin one | checked | built, not tried |

## Projects (top bar)

| Feature | Windows | Mac |
|---|---|---|
| A tab for each project folder | works | checked |
| A project is open in one window only. Opening it in another goes to the window that has it | checked | built, not tried |
| Hold Ctrl (Cmd on a Mac) to number the projects from left to right, and press 1 to 9 to go to one. Each window counts its own | works | built, not tried |
| Drag a project tab to another place in the row; the order comes back next time | works | built, not tried |
| + lists your 10 most recent projects. Picking one brings it back with its settings, folders and tabs | works | checked |
| The x next to a closed project takes it off that list. Choose Folder brings it back as it was | checked | built, not tried |
| Choose Folder, under that list, opens File Explorer's (or Finder's) folder window | built, not tried | built, not tried |
| Opening a project brings up its most recent session; a new one only if it has none | works | checked |
| Gear: starting plugins, MCP servers and skills for new sessions | works | built, not tried |
| A moved folder keeps its tab, and offers Find folder or Remove project | works | built, not tried |

## Reading and writing (in a session)

The real Claude still runs in its own terminal, behind this. **Terminal**, next to the title, shows it at any time.

| Feature | Windows | Mac |
|---|---|---|
| What Claude says is text to read, with headings, lists, tables and code. It appears while Claude writes it | works | built, not tried |
| Each step is one closed line: what Claude ran, read or changed, and how it went. Open it to see everything | works | built, not tried |
| It says all of this in the words of Claude's terminal, also why something did not run, and what Claude Code says in between | works | built, not tried |
| What only the terminal tells is there too: that Claude tries again, how long a command runs, what it waits for or left running | works | built, not tried |
| A row on the box for each helper that works in the background, as below Claude's own box | works | built, not tried |
| Uses the whole width of the window | works | built, not tried |
| Highlight text to copy it, in the conversation and in the terminal | works | built, not tried |
| A box to type in. Shift+Enter makes a new line, and all other keys go to Claude as before | works | built, not tried |
| `/` lists all of Claude's commands and your skills, with what they do, also by their other names | works | built, not tried |
| A `/` in the middle of a message lists them too, and the one you pick goes there | works | built, not tried |
| `@` lists the files of the project; `/add-dir` lists folders; `!` runs a shell command | works | built, not tried |
| Enter after a whole file name, such as `@notes.txt`, sends the message | checked | built, not tried |
| Files have short names, and the up arrow knows what you typed before, also when the project folder is a link | checked | built, not tried |
| Paste a picture into the box | works | built, not tried |
| Drop files on the window to give them to Claude | built, not tried | built, not tried |
| Claude's questions are asked in the box, with Claude's own answers. Or say no in your own words | works | built, not tried |
| Plans are shown to read. Accept them, or say what to change | works | built, not tried |
| Messages you send while Claude works wait above the box; the up arrow takes them back | works | built, not tried |
| Esc stops Claude. Esc twice goes back to an earlier message | works | built, not tried |
| The mode, the model and the effort are under the box. Click to change them | works | built, not tried |
| Claude's own screens, such as `/model`, `/resume` and `/usage`, open as Claude draws them, and then you are back | works | built, not tried |
| A pull request that Claude made is a link, as in Claude | checked | built, not tried |
| Claude's recap, after you were away for a while, is a quiet grey text that begins with "recap:" | checked | built, not tried |
| A long conversation opens at its end, and the rest comes when you scroll up | checked | built, not tried |

## Recite (beside the conversation)

Press Record and say what you think, also when it is a mess. Claude makes a prompt of it that you can send.

| Feature | Windows | Mac |
|---|---|---|
| The Recite button next to +, or Ctrl+Shift+R (Cmd+R on a Mac), opens a panel at the right. Each tab has its own | works | built, not tried |
| Record writes down what you say while you talk. Pauses are fine. Stop, Esc or Shape ends it | checked | built, not tried |
| It listens only while you can see the panel, and stops by itself after three minutes without a word | checked | built, not tried |
| Shape, or Ctrl+Enter, turns what you said into a structure to read and a prompt to edit. It knows the conversation | works | built, not tried |
| None of it gets into the conversation, and the Claude that shapes it cannot do anything, also when you say "delete that file" | works | built, not tried |
| Put in box adds the prompt to what is in the box. It is never sent for you | works | built, not tried |
| Copy takes the prompt as it is now, with your changes | checked | built, not tried |
| Say more and shape again: your own changes in the prompt stay | works | built, not tried |
| Works while Claude is answering. Esc stops the shaping, not Claude | works | built, not tried |
| Your words are still there after you close the panel, after `/clear`, and after a crash | works | built, not tried |

## Side chat (beside the conversation)

Claude's own `/btw`: ask something on the side, while Claude works or not. It stays out of the conversation.

| Feature | Windows | Mac |
|---|---|---|
| The Side chat button next to Recite, Ctrl+Shift+B (Cmd+B on a Mac), or `/btw` in the box opens it at the right. Each tab has its own | works | built, not tried |
| Claude answers from what it knows of the conversation, and may read files for it. What it read is shown | works | built, not tried |
| While the panel is open, it is one chat: Claude knows what you asked before in it | works | built, not tried |
| The x ends the chat, also in Claude. The next question starts a new one, which knows the conversation but not the questions before | works | built, not tried |
| Works while Claude answers, and does not stop it. Stop still stops Claude | works | built, not tried |
| Copy takes an answer. Use in conversation puts the question and the answer in the box. It is never sent for you | checked | built, not tried |
| Recite and the side chat share the place at the right. With both open, a switch at the top picks one | checked | built, not tried |
| Esc in the panel goes back to the box. It never reaches Claude | checked | built, not tried |

## Workflows (in the conversation and on the box)

Claude can start many agents at once, in phases: a workflow. While it runs, you can look at it and go on talking to Claude.

| Feature | Windows | Mac |
|---|---|---|
| Claude's question before a workflow shows what it is for, its phases and Claude's warning. "View raw script" shows the script | works | checked |
| One line in the conversation says how it goes: agents, time and tokens. It stays there when the workflow is over | works | checked |
| While it runs, a row on the box shows the same. Click it, and the workflow springs up from there; the conversation goes on above it | works | checked |
| Phases at the left, agents at the right. A thin grey moon is planned, a half yellow one is under way, a green one is done, and red went wrong | works | checked |
| Open an agent to see all it was asked and what it answered | works | checked |
| Click the row again, or press Esc, to close it. It opens again from its line, also long after | works | checked |
| Says when a workflow was paused, and follows it when it goes on | works | built, not tried |
| Says when a workflow was stopped, went wrong, or ended because Claude was closed | built, not tried | built, not tried |

## Session tabs and terminal

| Feature | Windows | Mac |
|---|---|---|
| Each tab is a real shell running the real Claude | works | checked |
| Dots: amber working, blue waiting for you, green finished, hollow not started, grey not running | works | checked |
| Drag a tab to another place in the row; the order comes back next time | works | built, not tried |
| Rename from the tab or the title | works | checked |
| Leaving Claude leaves a normal prompt; Start Claude brings it back | works | checked |
| In the terminal: drag the bar at the right to scroll, or click beside it to jump there. In a long Claude session the middle is close, not exact; the top and the end are exact | works | built, not tried |
| Pasting several lines in the terminal does not send them | works | built, not tried |
| Pasting a picture in the terminal | built, not tried | built, not tried |
| Typing Chinese with an input method | built, not tried | built, not tried |

## Plugins, MCP servers and skills (left panel)

| Feature | Windows | Mac |
|---|---|---|
| Tick boxes for this session only | works | checked |
| A project you add begins with the ticks you chose for the last one you added | checked | built, not tried |
| Save Selection restarts the session and keeps the conversation; Undo | works | checked |
| It waits while Claude works, and asks first if you have unsent text | works | checked |
| Lists your skills and plugins, and those of the project, however its path was typed | works | checked |
| Lists your MCP servers and those of the project, with a tick box to leave one out of a session | checked | built, not tried |
| A server you switched off with `/mcp` shows as off, and says how to turn it on | checked | built, not tried |
| A new skill or plugin shows up within a few seconds | works | checked |
| Settings: a global skills folder of your choice. Claude asks once if you trust it | works | checked |
| Choose Folder in Settings opens the system's folder picker | built, not tried | built, not tried |
| A plugin from a folder gets a tick box | works | built, not tried |
| Add plugin folder opens the system's folder picker | built, not tried | built, not tried |
| Above 20: search, and the most used first | works | built, not tried |

## Sessions (right panel)

| Feature | Windows | Mac |
|---|---|---|
| The same list as `/resume`, also when the project folder is a link | works | checked |
| Click or drag to open; folders to group | works | checked |
| The older a session, the longer the black bar behind its title | checked | built, not tried |
| Remove, to the Recycle Bin or Trash | works | built, not tried |
| Will not open a session that is open elsewhere; offers a copy | works | built, not tried |

## Known limits

- After closing, a half-finished reply, unsent text and other running commands do not come back.
- Claude deletes conversations after 30 days. An older tab offers a new session instead.
- The sessions list and the reading view read files, and a screen, that a Claude update could change. If the
  reading view is ever wrong, **Terminal** has the real thing.
- The first time in a project, the list behind `/` takes about ten seconds to appear: a second Claude, out of sight, opens its
  own list to read it. It is never asked anything. The list is read again once a day, and after a Claude update.
- Record uses Claude's own voice feature, as when you hold Space in Claude. So the sound goes to Anthropic, and you have to be
  logged in with a claude.ai account. It writes English, or the language that you set in Claude. Claude has no Chinese for this.
- Each time you press Shape, Claude reads the conversation once more. That counts towards your Claude limits.
- Recite keeps your words for the 20 sessions you used it in last.
- Claude does not save side chats. After Claude starts again, the panel says that the next question begins a new one.
- Claude's own Ctrl+X F, which turns a side chat into a helper, is not in the panel yet. It still works in the terminal.
- A tick can leave an MCP server out of a session, but cannot bring back one you switched off with `/mcp`.
  Servers that come with a plugin go on and off with it. Connectors from claude.ai are not listed.
- A global skills folder chosen in Settings works in Armstrong only, not in a Claude started elsewhere.
  It comes on top of Claude's own folder, which Claude always uses. It cannot be on the network (Windows).

## Changes

- **README** (2026-12-26): it now says what Armstrong is and how to install it on Windows and on a Mac. How to build it
  yourself moved to `SPEC.md`, which has a made-up home folder in its examples now.
- **0.8.1** (2026-12-26): **Reading uses the terminal's words**, letter for letter, and none of its own. Fixed: a command
  that did not run could look like one that failed, and did not say why, such as "Blocked by auto mode". Not there at all
  were what ended in the background, which files Claude was given, hooks that failed, messages from other sessions, that
  Claude tries again after an error, how long a command runs, and the helpers that still work. Auto mode's own question
  could not be answered in the box. And four of Claude's own tools had a line of raw data, which the terminal does not show.
  Some words are new for that reason: "Update" for "Edited", "5s · done 10:01 AM" for "Took 5 s", "! " for "You ran",
  "Queued" for "Goes next", and "recap:" for "Recap".
- **0.8.0** (2026-12-25): **Workflows**. When Claude runs a workflow, a row on the box shows how far it is. Click it, and its
  phases and agents spring up from the box, while the conversation goes on above. The line in the conversation keeps
  the totals, and Claude's question shows the phases. Before, there was only "Used Workflow", and raw data.

- **0.7.0** (2026-12-20): **Side chat**, Claude's own `/btw` in a panel beside the conversation. Ask while Claude works or
  not; Claude knows the conversation and what you asked before in the panel, and the answers stay out of the conversation.
  Closing the panel ends the chat. Open it with the Side chat button, Ctrl+Shift+B (Cmd+B), or `/btw` in the box.
  Fixed: a `/` in the middle of a message showed no list of commands.

- **0.6.0** (2026-12-19): **Recite**, a panel beside the conversation to think out loud in. Press Record and talk: your
  words appear while you speak. Then press Shape. A second Claude, out of sight, knows the conversation and turns your
  words into a structure to look at and a prompt to edit. Copy it, or put it in the box. Nothing is sent for you, your
  words do not get into the conversation, and the second Claude may not use any tool.
  Fixed: closing a tab in the moment that it started could leave its Claude running, out of sight.
- **0.5.4** (2026-12-19): Claude's recap is a quiet grey text under the answer now. It was in a blue box, which stood
  out more than the answer itself and did not say what it was.
- **0.5.3** (2026-12-19): the reading view is steady on a slow or busy computer. Before, the terminal could come
  forward for a moment while Claude started, which also took you back to the end of the conversation. A question
  could jump from the box to the terminal, a message that Claude already had could stay under "Goes next", and
  scrolling to the top could fail to bring the earlier part. A message could come back to the box though Claude had
  it. And when Claude stops by itself right after it
  started, you now always see its shell, with what it said.
- **0.5.2** (2026-12-19): when you add a project, the ticks for plugins, MCP servers and skills are the ones you
  chose for the last project you added. Changing a project later, with its gear, does not change them. What only
  the other project has, such as a skill in its own folder, is not taken along.
- **0.5.1** (2026-12-19): Enter after a whole file name, such as `@notes.txt`, now always sends your message. Before,
  it sometimes only added a space. In a project that you opened through a link or a short Windows name, files no
  longer show their whole folder, and the up arrow finds what you typed there before.
- **0.5.0** (2026-12-19): a new way to read and to write. What Claude says is now text to read, in friendlier
  letters, and each thing it does is one closed line that you can open. At the bottom is a box like on a web
  page, with the same commands, skills, `@` files and folders as before. Claude's questions and plans come up in
  that box, with Claude's own answers. Highlighting text copies it. The real Claude still runs behind this: the
  **Terminal** button next to the title shows it, and screens like `/model` open there by themselves.
  The letters are Commissioner, and Recursive Mono for code.
- **0.4.0** (2026-12-18): more than one window. The new button next to the gear opens another Armstrong,
  which you can drag to another screen or desktop. Each project is open in one window: opening it in
  another takes you to the window that has it. To move one, close it here and open it there. Ctrl
  with a number counts the projects of the window you are in. The X closes one window and its projects;
  Close all windows closes everything and brings it all back next time.
  The list behind + has an x next to each closed project, to take it off the list until you open it again.
  Fixed: closing Armstrong just after it opened could leave a question to Claude running for a moment.
  Fixed: after a crash, a session could say that it was open in another terminal, when Windows had given
  its process number to a part of Windows.
- **0.3.0** (2026-12-17): your MCP servers are in the left panel, under the plugins. Claude starts each one
  again for every session, used or not. Untick the ones a session does not need to save memory, or
  untick them behind a project's gear for all its new sessions.
  A new look around the terminal, in flat colours. The terminal is a little larger, because the gaps
  around it are gone, and the dot of a working session no longer pulses, so nothing on the frame keeps
  moving. A new icon: a moon with its daylight bent into a prompt.
- **0.2.6** (2026-12-14): the scroll bar stays where it is when the window or a side panel changes size.
  It used to jump to the end, or to the top, while the text stayed where it was.
- **0.2.5** (2026-12-14): long conversations no longer slow Armstrong down or take a lot of memory.
  It reads each conversation once, a line at a time, and after that only what was added. Resizing the
  window no longer reads it again for every step.
- **0.2.4** (2026-12-14): hold Ctrl to see a number on each project, and press the number to go there.
  The scroll bar keeps its place better when Claude is slow to answer. Save Selection while Claude
  works now always restarts the session afterwards; now and then it did not.
- **0.2.3** (2026-12-13): drag session tabs and project tabs into the order you want. A scroll
  bar at the right of the terminal that you can drag, also while Claude uses the full screen.
- **0.2.2** (2026-12-13): a new icon, an astronaut's helmet with your prompt in the gold glass. The bars
  around the terminal are 30% thinner: projects, session tabs, title, and the collapsed panels.
- **0.2.1** (2026-12-13): a gear at the top right, where you choose the folder for your global skills.
  Fixed: a plugin of one project was missing from the list when the project's path had been typed with
  other capitals. Fixed: new skills and plugins only showed after switching windows. Fixed: unticking a
  skill did nothing when the name in its file is not the name of its folder. Fixed: after a crash, a
  session could wrongly say that it was open in another terminal.
- **0.2.0** (2026-12-13): the + for projects opens a list of your 10 most recent projects, with Choose
  Folder under it. Opening a project brings up its most recent session instead of a new one.
- **0.1.0** (2026-12-13): first version.
