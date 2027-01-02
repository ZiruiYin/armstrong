# Armstrong features

**Version 0.8.6**, for Windows and Mac. This page lists what Armstrong does, its known limits, and what changed in each
version.

| Mark | Meaning |
|---|---|
| **works** | Tried on that system |
| **checked** | Passes the automatic test on that system, which uses a stand-in for Claude |
| **untested** | Included, but not tested on that system yet |

## Window

| Feature | Windows | Mac |
|---|---|---|
| Type `armstrong` in any folder to open it | works | untested |
| Several windows: the button next to the gear, or Ctrl+Shift+N (Cmd+N on a Mac). Each can go on another screen or desktop | checked | untested |
| Closing one of several windows closes its projects. They stay in the list under + | checked | untested |
| Close all windows: a button when more than one is open, or Ctrl+Shift+Q (Cmd+Q on a Mac). All of them come back next time | checked | untested |
| Windows return to the virtual desktop they were on | works | not possible |
| Typing `armstrong` again brings an open window to the front: a visible one, or the one used last | untested | untested |
| Projects, tabs and layout come back next time, also after a crash | works | checked |
| A warning before closing while Claude is working, with the sessions that would stop | works | checked |
| The version number, at the top right | works | checked |
| Settings, behind the gear at the top right | works | checked |
| Text size: Ctrl (Cmd on a Mac) with +, - or 0 | works | untested |
| A flat look: black marks the open project and tab, gold the next thing to press. A full moon is on, a thin one is off | checked | untested |

## Projects (top bar)

| Feature | Windows | Mac |
|---|---|---|
| A tab for each project folder | works | checked |
| A project is open in one window at a time. Opening it in another window goes to the one that has it | checked | untested |
| Hold Ctrl (Cmd on a Mac) to number the projects, and press 1 to 9 to jump to one. Each window has its own numbers | works | untested |
| Drag project tabs into any order. The order is kept | works | untested |
| + lists the 10 most recent projects. Picking one restores its settings, folders and tabs | works | checked |
| The x next to a closed project takes it off that list. Choose Folder brings it back as it was | checked | untested |
| Choose Folder, below that list, opens the system's own folder window | untested | untested |
| A project opens on its most recent session, or on a new one if it has none | works | checked |
| The gear sets the plugins, MCP servers and skills that new sessions start with | works | untested |
| When a folder was moved, its tab stays and offers Find folder or Remove project | works | untested |

## Reading and writing (in a session)

The real Claude runs in its own terminal behind this view. **Terminal**, next to the title, shows it at any time.

| Feature | Windows | Mac |
|---|---|---|
| Claude's answers as readable text, with headings, lists, tables and code, while Claude writes them | works | untested |
| Each step is one closed line: what Claude ran, read or changed, and the result. Open it for the details | works | untested |
| The same words as in Claude's terminal, including why something did not run, and Claude Code's own notices | works | untested |
| Live status from the terminal: retries, how long a command has been running, what Claude waits for or left running | works | untested |
| A row on the box for each helper that works in the background | works | untested |
| What a helper did and what it cost, on its step. Open the step for what it was asked and its report | works | untested |
| A message from a helper is one closed grey line. It is never shown as a message of yours | works | untested |
| Uses the full width of the window | works | untested |
| Highlighting text copies it, in the conversation and in the terminal | works | untested |
| A box to type in. Shift+Enter starts a new line, and all other keys work as they do in Claude | works | untested |
| `/` lists Claude's commands and your skills with their descriptions, and finds them by their other names too | works | untested |
| `/` in the middle of a message lists them too, and puts the chosen one there | works | untested |
| `@` lists the project's files, `/add-dir` lists folders, and `!` runs a shell command | works | untested |
| Enter after a complete file name, such as `@notes.txt`, sends the message | checked | untested |
| Short file names, and earlier messages on the up arrow, also when the project folder is a link | checked | untested |
| Paste a picture into the box | works | untested |
| Drop files on the window to give them to Claude | untested | untested |
| Claude's questions appear in the box with Claude's own answers. Or say no in your own words | works | untested |
| A message sent just after an answer is a message, and does not change the answer | works | checked |
| Plans are shown as text. Accept them, or say what to change | works | untested |
| Messages sent while Claude works wait above the box. The up arrow takes them back | works | untested |
| Esc stops Claude. Esc twice goes back to an earlier message | works | untested |
| The mode, model and effort are below the box. Click to change them | works | untested |
| Claude's own screens, such as `/model`, `/resume` and `/usage`, open as Claude draws them, and close back to the conversation | works | untested |
| A pull request that Claude made is a link | checked | untested |
| Claude's recap after a break is quiet grey text that begins with "recap:" | checked | untested |
| Long conversations open at the end. Earlier parts load when you scroll up | checked | untested |

## Recite (beside the conversation)

Press Record and think out loud, as messily as you like. Claude turns it into a prompt that is ready to send.

| Feature | Windows | Mac |
|---|---|---|
| Opens at the right with the Recite button next to +, or Ctrl+Shift+R (Cmd+R on a Mac). Each tab has its own | works | untested |
| Record writes down your words while you speak. Pauses are fine. Stop, Esc or Shape ends it | checked | untested |
| Listens only while the panel is visible, and stops after three minutes without a word | checked | untested |
| Shape, or Ctrl+Enter, turns your words into a structure to read and a prompt to edit, with the conversation in mind | works | untested |
| Your words stay out of the conversation. The Claude that shapes them cannot use any tools, whatever you say | works | untested |
| Put in box adds the prompt to the box. Nothing is sent by itself | works | untested |
| Copy takes the prompt with your changes | checked | untested |
| Say more and shape again. Your changes to the prompt are kept | works | untested |
| Works while Claude is answering. Esc stops the shaping, not Claude | works | untested |
| Words that you did not use yet are kept after closing the panel, after `/clear`, and after a crash | works | untested |
| After its prompt was copied or put in the box, the panel opens empty the next time. Bring back the last one shows it again | checked | untested |

## Side chat (beside the conversation)

Claude's own `/btw` in a panel: ask something on the side, at any time, without adding it to the conversation.

| Feature | Windows | Mac |
|---|---|---|
| Opens at the right with the Side chat button next to Recite, Ctrl+Shift+B (Cmd+B on a Mac), or `/btw` in the box. Each tab has its own | works | untested |
| Claude answers from what it knows of the conversation, and can read files. The files it read are shown | works | untested |
| An open panel is one chat: Claude remembers the earlier questions in it | works | untested |
| The x ends the chat. The next question starts a new one, which knows the conversation but not the earlier questions | works | untested |
| Works while Claude is answering, without stopping it. Stop still stops Claude | works | untested |
| Works while Claude asks for permission. That question stays open until you answer it | works | checked |
| While Claude shows a list of choices, a plan or a screen of its own, a side question waits. It is asked by itself after that | works | checked |
| Copy takes an answer. Use in conversation puts the question and answer in the box. Nothing is sent by itself | checked | untested |
| Recite and the side chat share the same place. When both are open, a switch at the top picks one | checked | untested |
| Esc in the panel goes back to the box, and never reaches Claude | checked | untested |

## Workflows (in the conversation and on the box)

A workflow is a script with which Claude runs many agents at once, in phases. Watch it while the conversation goes on.

| Feature | Windows | Mac |
|---|---|---|
| Claude's question before a workflow shows its purpose, its phases and Claude's warning. "View raw script" shows the script | works | checked |
| One line in the conversation shows the progress: agents, time and tokens. It keeps the totals afterwards | works | checked |
| A row on the box shows the same while the workflow runs. Click it to open the workflow below the conversation | works | checked |
| Phases at the left, agents at the right. A thin grey moon is planned, a half yellow one is running, a green one is done, and red has failed | works | checked |
| Open an agent to see its full task and answer | works | checked |
| Click the row again, or press Esc, to close it. The line in the conversation opens it again at any time | works | checked |
| Shows when a workflow is paused, and follows it when it continues | works | untested |
| Shows when a workflow was stopped, failed, or ended because Claude was closed | untested | untested |

## Session tabs and terminal

| Feature | Windows | Mac |
|---|---|---|
| Each tab is a real shell running the real Claude | works | checked |
| Coloured dots: amber is working, blue is waiting for you, green is finished, hollow is not started, grey is not running | works | checked |
| Drag tabs into any order. The order is kept | works | untested |
| Rename a session from its tab or its title | works | checked |
| Leaving Claude leaves a normal prompt. Start Claude brings it back | works | checked |
| A session that moves to the background stays in its tab, with its dot, its name and the warning before closing. Closing the tab stops it | works | checked |
| A scroll bar for the terminal: drag it, or click beside it to jump. In long full-screen sessions, positions in the middle are approximate | works | untested |
| Pasting several lines in the terminal does not send them | works | untested |
| Pasting a picture in the terminal | untested | untested |
| Typing Chinese with an input method | untested | untested |

## Plugins, MCP servers and skills (left panel)

| Feature | Windows | Mac |
|---|---|---|
| Tick boxes that apply to the current session only | works | checked |
| A new project starts with the ticks of the last one added | checked | untested |
| Save Selection restarts the session and keeps the conversation. Undo takes the changes back | works | checked |
| Save Selection waits while Claude works, and asks first if there is unsent text | works | checked |
| Lists your own skills and plugins, and those of the project | works | checked |
| Lists your own MCP servers and those of the project. Untick one to leave it out of a session | checked | untested |
| A server that was switched off with `/mcp` shows as off, with how to turn it on | checked | untested |
| New skills and plugins appear within a few seconds | works | checked |
| Settings: a global skills folder of your choice. Claude asks once whether to trust it | works | checked |
| Choose Folder in Settings opens the system's folder picker | untested | untested |
| Plugins loaded from a folder get a tick box too | works | untested |
| Add plugin folder opens the system's folder picker | untested | untested |
| With more than 20 entries: a search box, and the most used first | works | untested |

## Sessions (right panel)

| Feature | Windows | Mac |
|---|---|---|
| The same list as `/resume`, also when the project folder is a link | works | checked |
| Click or drag a session to open it. Group sessions in folders | works | checked |
| The older a session, the longer the black bar behind its title | checked | untested |
| Remove moves a session to the Recycle Bin or Trash | works | untested |
| A session that is open elsewhere is not opened twice. Armstrong offers a copy instead | works | untested |

## Known limits

- A half-finished reply, unsent text and other running commands do not come back after closing.
- In **Terminal**, the left arrow in an empty prompt moves the session to the background and opens Claude's list of agents.
  `/config` in Claude can turn that off. Tasks that are started from that list, or with `claude --bg`, belong to no tab and
  go on after Armstrong closes.
- If Armstrong crashes, a session in the background goes on. Its tab then says that it is open in another terminal, until
  it is stopped from Claude's list, `claude agents`.
- Claude deletes conversations after 30 days. A tab with a deleted conversation offers a new session.
- The sessions list and the reading view depend on Claude's files and on what its terminal shows, and a Claude update can
  change both. **Terminal** always shows the original.
- The first time in a project, the list behind `/` takes about ten seconds to appear. Armstrong reads it from a second
  Claude in the background, which is never asked anything. It does so again once a day, and after a Claude update.
- Record uses Claude's own voice feature, so the sound goes to Anthropic and a claude.ai login is needed. It writes
  English, or the language set in Claude. Claude's voice feature does not support Chinese.
- Each use of Shape makes Claude read the conversation once more, which counts towards the Claude usage limits.
- Recite keeps the words of the last 20 sessions it was used in.
- Claude does not save side chats. After Claude restarts, the next question begins a new one.
- Claude's Ctrl+X F, which turns a side chat into a helper, works in the terminal only.
- A tick can leave an MCP server out of a session, but cannot turn on one that was switched off with `/mcp`. Servers that
  come with a plugin follow their plugin. Connectors from claude.ai are not listed.
- A global skills folder chosen in Settings applies in Armstrong only, in addition to Claude's own folder. On Windows it
  cannot be on the network.

## Changes

- **Documentation** (2026-12-26): a shorter README with the steps to install on Windows and Mac, and clearer documents.
  Building from source is described in `SPEC.md`. Each release page shows only what is new in that version.
  Armstrong has the MIT license.
- **0.8.6** (2027-01-02): Recite begins empty when you are done with the last one.
  - Fixed: words and a prompt that were used long ago filled the panel again when it was opened in that session, for example
    after going to another project. Now it opens empty. Words that were not used yet are still there.
  - New: **Bring back the last one** in the empty panel, to say more about it.
- **0.8.5** (2026-12-31): the side chat works while Claude waits for you.
  - Fixed: a side question that was asked while Claude waited for permission was given up after 15 seconds, with a red note.
    Now it is answered, and the permission stays open.
  - Fixed: the same red note came while Claude showed choices, a plan or a screen of its own. Now the question waits, says so
    in grey, and is asked by itself after that.
  - Fixed: closing the panel in such a moment left the side chat open in Claude's terminal.
- **0.8.4** (2026-12-30): a session in the background belongs to its tab.
  - Fixed: a session that moved to the background showed a green dot while it was still working. Now the tab goes along with
    it: the dot, the name, the folder, and Save Selection, which waits for the reply.
  - Fixed: closing such a tab, its project or Armstrong gave no warning, and the session went on out of sight. Now there is a
    warning, and closing stops it, as for any other tab. The conversation is kept.
  - Fixed: the left arrow in an empty box moved the session to the background. In Reading it does nothing now.
  - Fixed: the sessions list could show a session in the background that could not be opened yet.
- **0.8.3** (2026-12-29): a message sent just after an answer is a message.
  - Fixed: a message sent within a moment of saying yes to Claude's question could count as a no, and stop the command
    that was just allowed. Now it goes to Claude as an ordinary message.
  - Fixed: a message sent in the same moment could leave a stray number in the box.
  - Fixed: a question that was answered could count as open until the command was over, mostly on a slow computer.
- **0.8.2** (2026-12-28): what helpers (subagents) report is shown as in Claude's terminal.
  - Fixed: a report that arrived while Claude was working looked like a long message from you, with raw tags in it. Now it
    is one closed grey line, "Message from @Explore", which opens to the report.
  - Fixed: the same report was shown on the box as "Queued" until Claude had read it.
  - Fixed: the step of a helper did not say what came of it. Now it says, for example, "Done (4 tool uses · 19.2k tokens ·
    13s)", and opens to the report instead of a note for Claude.
- **0.8.1** (2026-12-26): **Reading uses the same words as Claude's terminal.**
  - New in Reading: why a command did not run (such as "Blocked by auto mode"), what ended in the background, files given
    to Claude, failed hooks, messages from other sessions, retries after an error, how long a command has been running, and
    a row for each background helper.
  - Auto mode's own question can be answered in the box.
  - Changed words: "Update" instead of "Edited", "5s · done 10:01 AM" instead of "Took 5 s", "!" instead of "You ran",
    "Queued" instead of "Goes next", and "recap:" instead of "Recap".
  - Fixed: a command that did not run could look like one that failed.
  - Fixed: four of Claude's internal tools showed a line of raw data.
- **0.8.0** (2026-12-25): **Workflows.** A row on the box shows the progress of a running workflow, and opens to show its
  phases and agents while the conversation goes on. The line in the conversation keeps the totals, and Claude's question
  before a workflow shows its phases.
- **0.7.0** (2026-12-20): **Side chat**, Claude's own `/btw` in a panel beside the conversation. It knows the conversation
  and the earlier questions in the panel, and the answers stay out of the conversation. Open it with the Side chat button,
  Ctrl+Shift+B (Cmd+B on a Mac), or `/btw` in the box.
  - Fixed: `/` in the middle of a message showed no list of commands.
- **0.6.0** (2026-12-19): **Recite**, a panel for thinking out loud. Press Record and talk, then press Shape: a second
  Claude, which knows the conversation, turns your words into a structure to read and a prompt to edit. Copy the prompt or
  put it in the box. Nothing is sent by itself, and the second Claude cannot use any tools.
  - Fixed: closing a tab just as it started could leave its Claude running in the background.
- **0.5.4** (2026-12-19): Claude's recap is quiet grey text below the answer, instead of a blue box.
- **0.5.3** (2026-12-19): a steadier reading view on slow or busy computers. When Claude stops right after starting, its
  shell is shown with what it said.
  - Fixed: the terminal could come forward for a moment while Claude started.
  - Fixed: a question could jump from the box to the terminal.
  - Fixed: a message could be shown as waiting, or come back to the box, although Claude had received it.
  - Fixed: scrolling to the top could fail to load the earlier part.
- **0.5.2** (2026-12-19): a new project starts with the plugins, MCP servers and skills chosen for the last one added.
- **0.5.1** (2026-12-19): in projects opened through a link or a short Windows name, files have short names and the up arrow
  finds earlier messages.
  - Fixed: Enter after a complete file name, such as `@notes.txt`, sometimes added a space instead of sending the message.
- **0.5.0** (2026-12-19): **a new way to read and write.** Claude's answers are text to read, and each step is one closed
  line that opens. The box at the bottom has the same commands, skills, `@` files and folders as Claude's own, and shows
  Claude's questions and plans. Highlighting text copies it. The **Terminal** button shows the real Claude behind it. The
  fonts are Commissioner, and Recursive Mono for code.
- **0.4.0** (2026-12-18): **more than one window**, each on any screen or desktop. A project is open in one window at a time.
  Closing one window closes its projects, and Close all windows brings everything back next time. The x next to a closed
  project takes it off the list behind +.
  - Fixed: closing Armstrong right after opening it could leave a background request to Claude running for a moment.
  - Fixed: after a crash, a session could be reported as open in another terminal.
- **0.3.0** (2026-12-17): **MCP servers** in the left panel. Claude starts each server again for every session, so leaving
  out the unused ones saves memory. A new flat look with more room for the terminal, and a new icon: a moon with its
  daylight bent into a prompt.
- **0.2.6** (2026-12-14): the scroll bar keeps its place when the window or a side panel changes size.
- **0.2.5** (2026-12-14): long conversations take far less memory and time. Each one is read once, and after that only
  what was added.
- **0.2.4** (2026-12-14): hold Ctrl to number the projects, and press a number to jump to one. The scroll bar keeps its place
  better when Claude is slow to answer.
  - Fixed: Save Selection did not always restart the session when Claude was working.
- **0.2.3** (2026-12-13): drag session tabs and project tabs into any order. A scroll bar for the terminal, also in Claude's
  full-screen mode.
- **0.2.2** (2026-12-13): a new icon, and thinner bars around the terminal.
- **0.2.1** (2026-12-13): Settings, with a global skills folder of your choice.
  - Fixed: a project's plugin could be missing when the project's path was typed with different capitals.
  - Fixed: new skills and plugins only appeared after switching windows.
  - Fixed: unticking a skill had no effect when its name differed from the name of its folder.
  - Fixed: after a crash, a session could be reported as open in another terminal.
- **0.2.0** (2026-12-13): + lists the 10 most recent projects. A project opens on its most recent session.
- **0.1.0** (2026-12-13): first version.
