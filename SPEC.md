# Armstrong: tech spec

For version 0.8.1, 2026-12-26. What Armstrong does is in `FEATURES.md`.

## 1. What it is

Armstrong is a desktop program for Windows and Mac. Type `armstrong` in any terminal and its window
opens. Inside are your projects, each with tabs, and each tab is a real shell running the real Claude.
The text below describes Windows; section 9 lists what is different on a Mac.
Close it and open it again, and the same projects and tabs come back.

It does not imitate Claude or PowerShell. It runs them, draws the frame around them, and shows what Claude says in
a form that is easier to read.

**Not in this version:** sessions that keep working after Armstrong closes, and Linux.

## 2. Design decisions

| Topic | Decision |
|---|---|
| Window | Its own desktop window, a real `.exe`, no server and no browser |
| More windows | As many as you like, all of one program. A project is open in one of them, and is not moved: close it here, open it there |
| Closing one of several windows | You are done with it: its projects close. **Close all windows** brings every one back next time |
| Reading and writing | What Claude says is shown as text to read, and you type in a box. It shows what Claude shows, and adds nothing of its own. The real terminal is one click away |
| New session (+) | Claude, already started inside PowerShell. Leaving Claude leaves you at `PS C:\...>` |
| Closing | Everything stops, like PowerShell. Armstrong warns first only if Claude is working |
| Where you type `armstrong` | Makes no difference. It always opens the same way |
| Sessions list | The same list as `/resume`, including sessions started outside Armstrong |
| Plugins, MCP servers and skills | Tick boxes, then **Save Selection** restarts that session with the change |
| Root folder | The first time, one project opens at your home folder, `C:\Users\you` |
| Opening a project | + lists the 10 most recent projects, then **Choose Folder**. Their settings are kept |
| What a project opens with | Its most recent session, not a new one |
| Plugins loaded from a folder | **Add plugin folder** gives them a tick box too (`--plugin-dir`) |
| Save Selection while Claude works | Waits until the reply is finished, then restarts |
| Removing a session | Its conversation file goes to the Recycle Bin |
| Old conversations | Claude's own default: deleted after 30 days. Armstrong does not change it |
| Windows and Mac | One program, built for both |
| Version | Shown at the top right of the window |
| Documentation | `FEATURES.md`, updated with every change |

## 3. How it is built

```
 Armstrong (shown for Windows)
 ┌───────────────────────────────────────────────┐
 │ Screen (React + TypeScript)                   │  tabs, panels, dialogs
 │   xterm.js draws each terminal                │  the terminal VS Code uses
 ├──────────────── Tauri 2 ──────────────────────┤  window, and messages between the two halves
 │ Engine (Rust)                                 │
 │   tabs     one hidden Windows terminal each   │──► powershell.exe ──► claude.exe
 │   claude   sessions, live status, add-ons     │──► files in ~/.claude
 │   state    what is open, in which window      │──► %APPDATA%\Armstrong\state.json
 └───────────────────────────────────────────────┘
```

| Part | Choice | Why |
|---|---|---|
| Program | Rust + Tauri 2 | One small `.exe`, which uses the WebView2 that comes with Windows. Tauri 3 is still alpha |
| Terminal behind the screen | `portable-pty`: ConPTY on Windows, a normal pty on Mac | It is what each system's own terminals use, so programs behave the same |
| Terminal on the screen | `xterm.js` 6 | Colours, mouse, links and full-screen programs already work |
| Screen | React, TypeScript and CSS | One screen for both systems |

In the terminal, the input line stays at the bottom when Claude runs in its full-screen mode (`"tui": "fullscreen"`),
because Claude draws it there.

## 4. Behaviour

### Opening
1. The installer puts `armstrong.exe` in `C:\Users\you\.local\bin` and adds that folder to your PATH.
   PowerShell gets its prompt back straight away.
2. If Armstrong is already open, a window comes to the front: one you can already see, or else the
   one you used last. There is never a second Armstrong, only more windows of the same one.
3. It gives its tabs your normal Windows environment, not the one of the PowerShell you typed in. So
   an active conda environment or a surrounding Claude session cannot leak in.
4. First time ever: one project, your home folder. After that: what was open last time.

### Coming back
All projects and tabs return in the same order, with the same one selected. **Only the tab you are
looking at starts right away.** The others start when you click them, so ten tabs do not mean ten
Claudes at once. Starting a tab resumes its conversation and sends nothing to Claude.

What cannot come back: a half-finished reply, text you typed but did not send, and other commands
that were running, such as a dev server.

### Windows
- The button next to the gear, or `Ctrl+Shift+N`, opens another window. It has no project yet, and starts
  with the panels and text size of the window it came from.
- A project is open in one window at most. Opening it in another brings the window that has it forward,
  and shows it there. There is no moving: close it in one window, then open it with + in the other.
- The X of one of several windows means that you are done with it. Its sessions stop, its projects close
  and wait under +, and the window does not come back. It asks first if Claude is working there.
- The last window is Armstrong itself: it comes back as it was. So does every window after **Close all
  windows**, which is a button as long as there is more than one, or `Ctrl+Shift+Q`.
- Windows come back where they were, also on the virtual desktop they were on. If that desktop is gone,
  they open on the one you are looking at.
- How they agree: there is one program, and its Rust side (`state.rs`) has what is open. Each window draws
  from a copy. It sends what it changed, the Rust side writes that down and tells the other windows. To open
  a project, a window has to ask, and only one can get a yes. What it then changes in that project is
  only accepted from that window.

### Projects
- **+** lists the 10 projects you went to last, open ones too. Under them, **Choose Folder** opens the
  system's folder window. With fewer than 10, it lists the ones there are.
- The x next to a closed project takes it off that list. Nothing is thrown away: opening the folder again
  with Choose Folder brings the project back as it was, and puts it on the list. An open one has no x.
- A project from the list comes back as you left it: starting ticks, folders and tabs. Nothing is asked.
  Only a folder that is new to Armstrong asks which plugins, MCP servers and skills its new sessions
  start with.
- When a project opens, its most recent session comes up, also one that was made outside Armstrong.
  A folder without sessions gets a new one. Going back to a project that is still open shows the tab
  you left it on.
- Hold Ctrl (Cmd on a Mac) and the folder on each project tab turns into its number, from left to right,
  up to 9. Each window counts its own projects. Press the number to go there. The numbers wait 0.2 seconds, so Ctrl+C does not make them flash;
  a number works at once. Ctrl with a number never reaches Claude: a terminal reads Ctrl+3 as Escape.
- If that session is open in another terminal, the tab says so, as it always does.

### Tabs
- Dots: amber is working, blue is waiting for your answer, green is finished, hollow is not started,
  grey is not running right now.
- Drag a session tab or a project tab sideways to put it in another place. The others make room, Escape
  puts it back, and dragging a tab does not switch to it.
- Closing a tab stops that session. It stays in the sessions list.
- If you leave Claude, the tab stays a normal PowerShell, and the left panel offers **Start Claude**.
- `/clear` and `/resume` typed inside Claude switch to another session. The tab follows.
- **The background.** `/background`, or the left arrow in an empty prompt, makes Claude go on with the conversation in the
  background: under another id, and below a program of Claude's own instead of the tab's shell. To you it is the same session,
  so the tab goes along with it, with its name, its ticks and its folder.
  - After the left arrow, the Claude in the tab stays and only shows the other one. Its file in `sessions/` names it in
    `parkedJobId`, and its own `status` does not change any more. After `/background` it leaves, and the `continued-in` line at
    the end of the conversation file says where it went.
  - Until something is said there, Claude can only bring back the earlier id. So the tab keeps that one until then.
  - Closing the tab, its project, its window or Armstrong also runs `claude stop <number>`. So does a restart, which then
    brings the conversation back in the tab.
  - The box in the reading view keeps the left arrow to itself. In the terminal it works as in Claude: the setting for
    it, `leftArrowOpensAgents`, is not read from a session's own settings.
- Keys match Windows Terminal: `Ctrl+Shift+T` new, `Ctrl+Shift+W` close, `Ctrl+Tab` next. Every other
  key goes to Claude. Browser keys such as F5 are switched off. `Ctrl` with `+`, `-` or `0` changes the text size.
- Closing a project's tab keeps its sessions and folders. Adding the same folder again brings them back.

### Reading and writing

Claude runs in its terminal as always. The reading view lies over it. **Reading** and **Terminal**, at the right of
the title, switch between the two, and what you typed goes along. Three things are put together (`src/talk.ts`):

| From | What it gives |
|---|---|
| Claude's conversation file | Everything that was said and done. It has the last word, but it is a little late |
| Claude's hooks | What it says and does at this moment, and its questions |
| The picture in its terminal | If it is working and at what, the mode, its own words and choices for a question, its notes, what it waits for, its helpers, and what is typed in its box |

- **The words are the terminal's**, letter for letter, and Reading adds none of its own. Claude's file does not have most of
  these sentences: Claude makes them while it draws. So `src-tauri/src/claude/words.rs` makes the same ones from what the file
  does have, and the names of the steps ("Ran", "Update", "Fetch") are in `src/Reading.tsx`. What is in no file, such as
  "retrying in 1s · attempt 1/10", is read from the picture (`src/claude.ts`).
  - Left out are Claude's hints about its keys, its counts of steps ("1 shell command"), and the word it makes up for the
    end of a turn ("Baked for"). When Claude draws several steps as one line, Reading has a line for each.
  - `test/words.mjs` is a conversation with all these sentences. `npm run test:words` opens it in the real Claude,
    without an account or the internet, and compares its terminal with Reading. **Run it when Claude has a new version.**
- **Nothing is hidden without a sign.** A tool that Armstrong does not know gets a line too, with all it was given and
  gave back. Only the four that the terminal does not show either have none: ToolSearch, Yield, ReadNotifications and ListAgents. A screen that only Claude can draw is shown as Claude draws it: the terminal comes forward when
  Claude's box goes away, and the reading view comes back with the box. Notes that Claude hides are not shown here either.
- **Helpers write to Claude, not to you.** A report or message from a helper is one closed grey line, "Message from @Explore",
  also while it waits for Claude to read it. Claude's file puts it where your own messages stand, as raw text with a frame
  around it for Claude. Its `origin` tells the difference: `peer` with a `senderTaskId` is a helper, and `handbackReportText` is the clean
  report. The terminal shows no line for a report of `web-fetch` (`webFetchReport`), so Reading has none either. The step that
  started the helper opens to the report: from its own result, or for one in the background from that message.
- **Everything that folds starts closed.** There is no button to open all of it; for that there is the terminal.
- **Sending.** Your text is typed into Claude's own box, in pieces of at most 240 letters, because Claude shows a
  longer one as a paste. Between two lines goes Ctrl+J. Then Armstrong waits until Claude has drawn it, and presses Enter. A key you press
  meanwhile waits for that. Claude's box is emptied first: what was in it comes to yours.
- **Questions.** Claude tells a hook what it wants to do, and shows its own dialog at the same time. Your choice is
  pressed in that dialog, so it is always one of Claude's own. The first answer counts, also one given in the
  terminal. Some of Claude's questions have no numbers, such as the one of auto mode when it cannot check something. There
  the arrows go to your choice, and Enter is only pressed once Claude has marked it. No in your own words is Claude's No, and then your words as a message. The answers to a set of
  questions go back through the hook. An Enter within 0.7 seconds after a question comes up does not answer it: it was meant for your message.
  After an answer, a question counts as open until it has been gone from Claude's screen for 0.3 seconds, because Claude may only be
  drawing it again. What is sent in that time waits for it to be over, and is a message, not a no.
  Claude may draw a question before its hook tells of it. So its screen is looked at again when the hook comes, and before a choice is pressed.
- **A `/` in the middle of a message**, after a space, lists the commands too, as Claude does. The one you pick is put there,
  as a word of the message. A path such as `/usr/bin` is not taken for one, and a whole name needs nothing more: Enter sends.
- **The list behind `/`.** Claude tells other programs about a part of its commands only. So a second Claude, out
  of sight, opens its own list and walks through it once (`src/menu.ts`). It is asked nothing, so it costs
  nothing, runs no hooks, and does not show up on your other devices. The list is kept for a day, for each project and selection.
  Their other names, and what belongs after them, come from what Claude tells other programs.
- **Taking back.** What you take back, or go back before, stays in Claude's file as a side branch. Armstrong follows
  the links between the lines, and leaves it out, as Claude does.
- **News comes late on a slow computer, and in any order.** A prompt in the shell may be old news, from before Claude began. So it
  has to stay for a moment before the terminal comes forward: 0.2 seconds when Claude said goodbye, 1.2 when it did not, and 3 when
  its box was never there. A question may be on Claude's screen before its hook tells of it. And a hook may tell of a message
  after the file has it, with the answer: the same words within 10 seconds are the same message.
- **Long conversations.** The last megabyte is read first, and the part before it when you scroll up.
- Highlighting text copies it at once. Pulling across a step does not open it.

### Recite

A panel at the right of the reading view, to think out loud in. You press Record and talk, or type, and get back a
**structure** to read and a **prompt** to edit. Then you copy that, or put it in the box. The state of each tab is in
`src/recite.ts`, the panel in `src/RecitePanel.tsx`, and the Claude behind it in `src-tauri/src/claude/recite.rs`.

- **A second Claude does it**, out of sight: a copy of the session that is never saved. So it knows the conversation, and
  the conversation does not know about it. It also works while Claude is answering.
- **It cannot do anything.** People say "delete those files" out loud. Two things together stop that: `--permission-mode
  dontAsk`, which says no to all that would need a question, and `"ask": ["*"]` in its settings file, which makes every
  tool need one. Without the second, a tool that the project always allows still runs.
  `"deny": ["*"]` is safe too, but takes the tools out of what Claude is given. Then it has to read the whole
  conversation as new, which is slow and costs more.
- **Your words go in through stdin only**, never on a command line, where other programs can see them.
- **Record** (`src/hear.ts`) uses Claude's own voice feature, which writes down what you say while Space is held. Another Claude, out
  of sight, starts when the panel opens, so that it is ready when you press Record. Then Space is held for it, and the words are
  read from its box, the grey ones too, so you see them while you talk. Letting go gives the last words.
  - Space is held on the Rust side (`tabs.rs`), because the clock of a web page goes slowly when its window is out of sight.
  - It is started for this only: it may use no tool, runs no hooks and no MCP servers, and is never sent anything. It is used once.
  - It never starts in full screen. Claude takes a full-screen Claude that is closed within ten seconds for a crash, and after two of
    those it turns full screen off for all your sessions.
  - When it ends by itself while you talk, another one goes on at once. After three minutes without a word it stops.
  - It listens only while the panel is in sight. Closing the panel or going to another tab stops it, and keeps the words.
- **Nothing is sent by itself.** Put in box adds the prompt after what is in Armstrong's box. If a shell command is
  there, it says no, because the prompt would become a part of that command.
- **Saying more.** Shape gives Claude all you said, and the prompt with your changes. When what you said is about something
  new, the old prompt is left out, unless you changed it and did not use it yet.
- **The answer** has two parts between tags. If Claude forgets the tags around the prompt, all of it is the prompt, so
  that nothing is lost.
- **Escape** stops the shaping, or closes the panel. It never goes on to Claude. After 120 seconds the shaping is stopped.
- **Your words** are kept by session for the newest 20, at most a second after you type them. After `/clear` they go
  along to the new session. They are removed with the session.
- **A used one is over when the panel closes.** When the prompt was copied or put in the box, and nothing was said or changed
  after that, the panel is empty the next time it opens, also after a restart. **Bring back the last one** shows it again, to
  say more about it. It is there until you start again, or close the tab or Armstrong. Words that were not used yet always stay.
- In a window narrower than 900 pixels the panel lies over the conversation.

### Side chat

Claude's own side chat (`/btw`), in a panel at the right of the reading view. Nothing new is made for it: Armstrong
presses Claude's own keys in its terminal, and the answers come with Claude's hooks. The state of each tab is in
`src/side.ts`, the panel in `src/SidePanel.tsx`, and the keys in `src/talk.ts`.

- **What Claude does.** `/btw <question>` opens a side chat. Claude answers from what it knows of the conversation, and may
  read files, but not run commands. What is asked there does not get into the conversation, or into its file. In that side
  chat, more questions go on from the ones before. Each new `/btw` starts another one, which does not know the others.
  Claude does not save side chats.
- **The rule here: an open panel is one chat.** The first question is a new `/btw`. The next ones go into that side chat.
  The x closes it, in Claude too (Ctrl+X X), and the next question is a new `/btw`. `/btw` typed in the box goes to the
  panel, into the chat that is open.
- **Where the cursor is.** Claude's box and its side chat each take what is typed. Ctrl+X Tab goes from one to the other.
  The cursor stays in Claude's box, except for the moment that a question is typed in the side chat. Armstrong reads
  where it is from the side chat's last line ("ctrl+x tab to type here" when it is not there). Before a message, a key or
  Stop, the cursor goes back to the box, with Ctrl+X Tab and never with Esc, which would hide the side chat.
- **While Claude waits for you.** When Claude asks for permission ("Do you want to …"), its box is away. It comes back when
  two words or more arrive at once, and the permission stays open. It does not for a single key, or after another
  key, such as an arrow. Then Enter would say yes, and a number would pick an answer. So `/btw side` goes first, every time, and
  your own words only follow when that is seen in the box. While it is there, a permission that comes up just then waits
  behind it and gets none of the keys. Before Enter, Armstrong looks again. When the box is empty, the permission comes back.
  - In a list of choices or a plan, typed words would be the answer. There, on a screen of Claude's own, and when the
    box does not come back, the question waits in the panel. It is asked when the box is there.
  - Closing the panel then ends the side chat as soon as the box is there.
- **Two ways to draw it.** In full screen, Claude draws its side chat as a column at the right, from the top down to its
  box, and its own lines are cut at the column's edge. Otherwise it is a frame right above its box. Armstrong finds both
  (`src/claude.ts`). Beside a column, only the part to its left is read as the conversation, so that Claude's line about
  its work is still found.
- **Hooks.** The side chat's helper has no kind (`agent_type` is empty). Its steps come as `PreToolUse` and `PostToolUse`
  with its `agent_id`, and its answer as `SubagentStop` with `last_assistant_message`. Claude also makes such helpers to name
  a side chat; those stop without a message and are left out. Helpers of a kind stay out, as before.
- **An answer that does not come.** While a question waits, Claude's side chat says "Answering…". When it has said
  nothing for 10 seconds, the panel says that no answer came.
- **Escape** in the panel goes back to the box. It never goes on to Claude.
- Recite and the side chat share the place at the right. The one opened last is in front, and a switch at the top picks one.
  Claude's Ctrl+X F (make it a helper) and Ctrl+X S (send to the main prompt) are not used: **Use in conversation** puts the
  same words in Armstrong's box.

### Workflows

Claude's workflows: a script that starts many agents, in phases. Which ones there are is in `src/flows.ts`, what you see in
`src/Workflow.tsx`, and what is read from Claude's files in `src-tauri/src/claude/workflows.rs`.

- **What is planned** is only in the script, in `export const meta = {…}` at its top. Claude only takes one without
  anything to work out in it, so Armstrong reads it as data and never runs it. Which agents come is not known before they start.
- **While it runs**, Claude keeps a journal: which agent started, in which phase, and which one is done. Each agent has a
  conversation file of its own; its model, tokens and times come from that. Armstrong reads them once a second, only while
  a workflow runs and its tab is in sight.
- **At the end** Claude writes one file with everything, also when you stop or pause it. For both it says "killed". Only
  its notice in words tells a pause from a stop.
- **After a pause** the run keeps its name and its folder, but is a new task. So the last file only counts when it names the
  task that was started last. The line of the first start then only says how that part ended.
- **When Claude is closed**, its workflows end, and it writes nothing. So a workflow only counts as running while the Claude
  that runs in the tab is older than the workflow.
- **On the box.** The panel always has the same height, and the end of the conversation moves up with it. A question of
  Claude's takes its place until it is answered. Escape closes the panel first, and only then stops Claude.
- Stopping, pausing and saving a workflow is done in Claude's own screen: type `/workflows`.

### The scroll bar of the terminal

- It sits in the empty strip at the right of the terminal and hides when there is nothing to scroll.
- In a plain terminal, and in Claude's classic look, the terminal keeps the text, so the bar is exact.
- In Claude's full screen (`"tui": "fullscreen"`), Claude keeps the text and does the scrolling. It does
  not say where it is or how long the conversation is. So Armstrong (`src/scrollBar.ts`):
  - follows the lines as they move from one picture of the screen to the next;
  - guesses the length from the conversation file, and counts it the first time you drag to the top;
  - reads that file a line at a time, once for each width of the window, and after that only what was
    added; while the window changes size, it waits until the size stays the same;
  - stays where it is when the window or a side panel changes size: Claude draws everything again then,
    fills each line with spaces to the new width, and keeps the same line at the top;
  - goes in small steps until it knows the length, because Claude lands in the wrong place when the first
    jump after opening is far;
  - never asks again while an answer may still come, and learns how long Claude takes to answer;
  - moves Claude with its own keys: `Ctrl+Home`, `Ctrl+End`, `PgUp`, `PgDn` and the wheel.
- Nothing is changed in Claude or its settings. If Claude changes these keys, dragging stops working there
  and the wheel still does.

### The look
- Everything around the terminal is flat colour: no pictures, no see-through layers, nothing that keeps
  moving. It must never take room from the terminal.
- Black is where you are: the open project, and the open tab, which runs into the terminal. Gold is what
  to press next. Both the open project and the gold button end in the point of a prompt, like the icon.
- The bar behind a session grows with its age: quickly in the first hours, then slower, up to a month.
- The letters are Commissioner, which is plain but has a hand in it, and Recursive Mono for code. The files are in
  `src/fonts/`, for Latin letters only, under the SIL Open Font License. Other scripts come from the system. The terminal keeps its own letters.
- Where you type is light, and what Claude says is on black. Claude's steps are lines in grey, so that its words stand out.
- The icon is drawn by `src-tauri/icons/art/moon.html`, which works out the light on a piece of Moon ground.
  Up to 64 pixels it is the simpler `small.svg`. `npm run icons` makes every file from these two.

### Plugins, MCP servers and skills (left panel)
- **Skills:** your own, from `~/.claude/skills`, the folder chosen in Settings, and the project's
  `.claude/skills` and `.claude/commands`. **Plugins:** the ones you installed. Built-in ones, and the document skills
  Claude syncs from claude.ai, are hidden.
- A skill that comes inside a plugin is switched with its plugin. Claude has no separate switch.
- **Add plugin folder** adds a plugin that is not installed. Armstrong remembers the
  folder, and ticking it loads it with `--plugin-dir`.
- **MCP servers** are programs, or places online, that give Claude more tools. Claude starts its own copy of
  each for every session, used or not. Listed are the ones you added, for every project or for this
  one, and the ones in a `.mcp.json` in the project's folder or above it.
  - `claude mcp list` starts every server to see if it works, so Armstrong reads Claude's files instead.
  - Unticking one leaves it out of that session. A server that you switched off with `/mcp` is shown as
    off, without a working box, because a session's settings can only leave servers out.
  - A server that comes inside a plugin goes with its plugin. Connectors from claude.ai run online, take
    no memory here, and are not listed.
  - Under the mouse it says where a server comes from and where it runs, never its command or full address:
    those can hold a password.
- Above 20 entries, a search box appears, the most used come first, and the ones that are off and rarely used only show when you search.
- Ticking changes nothing yet. **Save Selection** appears at the bottom of the panel, with **Undo**.
- Saving closes that tab's PowerShell and starts a new one that resumes the same conversation with
  the new selection. If Claude is working, the button says it will restart when the reply is finished.
  If you have unsent text, Armstrong asks first.
- It changes only this session. Your Claude settings files are never edited.
- The list looks for new plugins, MCP servers and skills every 4 seconds. Claude is only asked for its plugins, which
  takes about a second, when one of its plugin or settings files has changed.
- The gear on a project sets the starting ticks for **new** sessions in that project.
- When you add a project, you choose those ticks first. They begin as you chose them for the last project you added
  (`lastChoice`), in every window. The gear does not change that. The new project only gets what its own list
  shows: a choice about a skill that only another project has is kept for later, but not given to this one.

### Settings (gear at the top right)
- **Global skills folder.** Without a choice it is Claude's own, `~/.claude/skills`. Another folder comes
  on top of that one, because Claude always uses its own. Plugins need no setting: Claude manages them.
- Claude has no setting for this folder. It does load `.claude/skills` from any folder it is given with
  `--add-dir`. So Armstrong keeps a small folder for each one you choose, where that name is a link to
  yours: `%APPDATA%\Armstrong\skills\<short name>\global`. Nothing is copied.
- Claude asks whether you trust a folder it is given. In a normal session that answer holds for that
  session only, so every tab would ask. Given to a Claude started inside the folder, it lasts, by the folder's full path. That is the
  terminal in the dialog after **Save**. Armstrong only reads the answer; it never gives it. Without a yes,
  the folder is not used. Each folder is asked about by itself.
- Sessions that are running keep the folder they started with. The left panel then offers
  **Restart session**, which waits and asks in the same way as Save Selection.
- When two skills have the same name, Claude's own folder wins. The other is `/global:name`, and one tick
  switches both.

### Sessions (right panel)
- Drag a session into the main area, or click it, to open its tab or switch to it.
- Folders exist only in Armstrong. Claude does not know about them.
- **If a session is already open in another terminal, Armstrong will not open it a second time.**
  Claude's documentation warns that messages can go missing. It offers to open a copy instead.
- Renaming also changes the name `/resume` shows. A `/rename` inside Claude shows up in Armstrong.

## 5. How it talks to Claude

| Need | How | Official? |
|---|---|---|
| Start a new session | `claude --session-id <id> --settings <file>` | Yes |
| Bring one back | `claude --resume <id> --settings <file>` | Yes |
| Skills on or off | `skillOverrides` in that settings file, by the name of the skill's folder | Yes |
| Skills from a folder of your choice | `claude --add-dir <folder with a link>` | Yes. The link is Armstrong's own addition |
| Whether you trust that folder | `hasTrustDialogAccepted` in `~/.claude.json`, only read | **No** |
| Plugins on or off | `enabledPlugins` in that settings file | The setting is. Using it for one session is not spelled out, but it works |
| MCP servers: which there are | `~/.claude.json` and `.mcp.json`, only read | Both are described. That the first one goes by the repository's folder is not |
| MCP servers off | `deniedMcpServers` in that settings file | The setting is. Using it for one session is not spelled out, but it works |
| Working, waiting or finished | Watch `~/.claude/sessions/`. Fall back to `claude agents --json` | Only the fallback |
| Which session went to the background, and where | `jobId` and `parkedJobId` in `~/.claude/sessions/`, and `continued-in` in the conversation file | **No** |
| Stop a session in the background | `claude stop <number>` | Yes |
| List and titles | Read the start and end of each conversation file | **No** |
| What was said and done | Read the conversation file, and after that only what was added | **No** |
| What it does at this moment, and its questions | `http` hooks in that settings file, to an address on this computer with a secret in it | Yes |
| The side chat: asking, more questions, closing | `/btw`, Ctrl+X Tab and Ctrl+X X, typed in its terminal | The keys are. That its answer comes as `SubagentStop` with no `agent_type` is **not** |
| Where the cursor is, and the side chat's state | Read the picture in the terminal (`src/claude.ts`) | **No** |
| How a workflow goes | Read its journal, the files of its agents and its last file (`src-tauri/src/claude/workflows.rs`) | **No** |
| Mode, choices, typed text, and all commands | Read the picture in the terminal (`src/claude.ts`) | **No** |
| Hints for commands | `initialize`, as Claude's own SDK asks it | Only through the SDK |
| Rename | Add one `custom-title` line to the conversation file, as Claude's own SDK does | Only through the SDK |
| Plugins from a folder | `claude --plugin-dir <folder>` | Yes |
| What you say, as text | Claude's voice feature: `voice` in that settings file, Space held down, and its box read from the terminal (`src/claude.ts`) | The setting is. Reading its box is **not** |
| A prompt out of what you say | `claude -p --resume <id> --fork-session --no-session-persistence --permission-mode dontAsk --max-turns 1`, with `"ask": ["*"]` in its own settings file | Yes |
| Order by most used | Usage counts in `~/.claude.json` | **No** |

A Claude that was killed leaves its file in `~/.claude/sessions/`, and its process number can go to another
program. So a file only counts when that program was already running at the file's `startedAt`. Windows does
not say when its own programs began; those only count when they are called `claude` or `node`.

A session with no messages has no file yet, so it cannot be resumed. Armstrong starts it again with
the same id.

**The main risk is the rows marked No.** Claude updates itself, and an update could change those
files. So:
- all of this code lives in one folder, `src-tauri/src/claude/`;
- a test compares Armstrong's list with Claude's own SDK, which has an option to match `/resume`. The SDK is
  used only for that test, because shipping it would mean shipping Node too;
- if a file cannot be read, the session still appears, with its last known title. Opening and running
  sessions does not depend on these files;
- what is read from the picture in the terminal sits in one file, `src/claude.ts`. When it does not know a screen,
  the terminal comes forward. And **Terminal** always works.

## 6. What is saved

`%APPDATA%\Armstrong\state.json`, written shortly after every change, so a crash loses almost nothing.
The previous copy is kept, and used if the file is damaged.

```jsonc
{
  "version": 1,
  "windows": [{
    "id": "main", // later ones have a long random name
    "place": { "x": 80, "y": 60, "width": 1672, "height": 1128, "maximized": false },
    "desktop": "<id of the virtual desktop>",
    "view": { "panels": { "left": true, "right": false }, "fontSize": 13, "activeProject": "p1" }
  }],
  "screen": {
    "pluginFolders": ["C:\\path\\to\\my-plugin"],
    "skillsFolder": "C:\\path\\to\\skills", // only when it is not Claude's own
    "lastChoice": { "skills": {}, "plugins": {}, "folders": {}, "servers": { "notes": false } }, // what the next project you add begins with
    "projects": [{
      "id": "p1", "name": "you", "path": "C:\\Users\\you", "open": true, "window": "main",
      "unlisted": false, // true: not on the list behind +
      "defaults": { "skills": { "my-skill": true }, "plugins": {}, "folders": {}, "servers": {} },
      "tabs": [{ "id": "t1", "sessionId": "<session id>" }], "activeTab": "t1",
      "folders": [{ "id": "f1", "name": "Research", "open": true, "sessions": ["<session id>"] }]
    }],
    "sessions": { "<session id>": { "title": "last known", "started": true, "addons": { "skills": {}, "plugins": {}, "folders": {}, "servers": {} } } }
  }
}
```

The file also has `window`, and the first window's view inside `screen`. Those are for 0.3.0 and older, so that
you can go back to them. They show every open project in their one window.

What you said in Recite is not in this file. It is in the window's own storage (`localStorage`), under `recite <session id>`.

An add-on missing from a session's list follows your normal Claude settings. Conversations are never
copied here. They stay where Claude keeps them.

## 7. When things go wrong

| What happens | What you see |
|---|---|
| `claude` is not found | A normal PowerShell tab, with a message above it |
| A project folder was moved or deleted | Its tab stays, with **Find folder** and **Remove project** |
| The global skills folder is gone | The skills list says so. Sessions start without it |
| A saved conversation is gone | The tab says so and offers a new session |
| PowerShell ends (you typed `exit`) | The tab closes, as in Windows Terminal |
| Save Selection fails to restart | The old selection comes back, and a message says why |
| Recite fails, for example at a usage limit | Claude's own words for it in the panel. What you said is still there |
| Record hears nothing, or may not use the microphone | Claude's own words for it in the panel |
| The Claude behind Recite wanted to use a tool | "Claude tried to do this instead of writing it down. Try again." |
| A side question gets no answer | After 10 seconds without "Answering…": "No answer came. Claude's terminal may say why." |
| A side question while Claude shows choices, a plan or its own screen | It waits, the panel says for what, and it is asked by itself after that |
| The side chat was closed in the terminal | The next question starts a new one, and the panel says so |
| Claude starts again while the side chat is open | The panel says that the next question begins a new side chat |

## 8. What was tested

**By itself, every time** (`npm test`, then `npm run test:app`). The second one opens the real window
off the screen, twice, with a stand-in for Claude, and uses it: tabs, titles, renaming, fast typing,
dragging, Save Selection, the closing question, a second window, and everything coming back. At the same time it
does this with a second Armstrong for the reading view, where the stand-in has a screen, a file and hooks like Claude's:
sending, steps, questions, plans, the lists, Claude's own screens, long conversations, Recite, workflows, and the side chat, which
the stand-in draws in both of Claude's ways. The stand-in also writes the conversation of `test/words.mjs`, and every sentence of it has
to be in Reading. It also checks that nothing keeps running. `test/sessions.mjs` compares the sessions list with Claude's own SDK: no
differences in 116 folders.

**By hand, with real Claude Code 2.1.345 on Windows:** a new line and Chinese letters, a real reply,
a skill switched off in the middle of a conversation, copying by dragging, pasting, resizing, stopping a
reply, refusing a session that is open elsewhere, removing to the Recycle Bin, and killing the program
and opening it again. For the skills folder: no, then yes to the question about trust, a session that
starts without asking again, a skill that runs and reads its own file, one added while Claude runs, one
switched off, and back to Claude's own folder.

**By hand, with real Claude Code 2.1.352 on Windows**, for the reading view: an answer with all kinds of formatting, steps,
questions (yes, no, no in words, all edits from now on, two at once, one from a helper), sets of questions, a plan that was
changed and then accepted, messages that wait, stopping, going back, `/model`, `/resume`, `/usage`, `/clear`, `/compact`, `/exit`,
a picture, long pastes, `!`, `@`, `/add-dir`, the editor with Ctrl+G, larger letters and a narrow window. The reader was
compared with the links between the lines in 13 long conversations: the same messages in 12, and one more in the last.

**By hand, with real Claude Code 2.1.353 on Windows**, for Recite, typed and not spoken: with and without a conversation, while
Claude answered, after `/clear`, saying more after changing the prompt, half in Chinese, 6,000 letters at once, "just
delete the readme" in a project that always allows `rm`, stopping it, and killing Armstrong a second after typing. The
conversation's file stayed the same, byte for byte, and the sessions list had nothing new. In a conversation of 150,000
tokens, with Opus 5.5, it took 8 seconds, and all but 1,400 tokens came from Claude's cache. Claude's voice feature was tried with a
real microphone for 25 seconds, out of sight and started in the same way, but not yet with the Record button itself.

**With real Claude Code 2.1.358 on Windows**, for the words of the terminal: `npm run test:words` found the same words
in the terminal and in Reading, in 72 cases. What happens while Claude works was tried in Armstrong with the real Claude and a pretend
server: a command that counts, two helpers, a workflow, trying again after an error, a command left running, a question with a
yes and with a no, an edit, and stopping. Auto mode's own question was read from a recording of the real terminal, and answered with the
stand-in. Tested only with the made-up conversation: failed hooks, notes from an editor, and saved memories.

**By hand, with real Claude Code 2.1.353 on Windows, in full screen**, for the side chat: a question that read a file, a
question that went on from the one before ("Teal"), messages after it, `/btw` from the box while Claude wrote a story,
Stop with the cursor in the side chat, closing, and a new one after that, which did not know the questions before. Claude's
work stayed in sight all the time. Then the same, more briefly, with the frame above the box that Claude draws when it is not
in full screen. A `/` in the middle of a message listed the real commands.

**With real Claude Code 2.1.358 on Windows**, for the side chat while Claude waits, in Armstrong's own window: a new question, a
follow-up and a long one while it asked for permission, a yes and a no after that, and closing the panel meanwhile. Permissions that
came up at different moments while a side question was typed: none was allowed without a yes. A side question
that waited: after an arrow in the terminal, at a list of choices, and at `/model`. Only in its terminal: edits, and pages from the web.

**By hand, with real Claude Code 2.1.358 on Windows**, for workflows: the question, its raw script and back, a workflow with two
phases, the panel while it ran, pausing it in Claude's own screen, letting it go on, and its end. What Claude writes when one is
stopped, goes wrong, or is cut off by closing Claude was tried in its terminal, and not in Armstrong's window.

**With real Claude Code 2.1.358 on Windows**, for sessions in the background, in Armstrong's own window: the left arrow in the
box and in the terminal, coming back with Esc, a command that ran in the background with the dot at working, the question before
closing, closing while it worked, `/background`, Start Claude after that, and closing Armstrong. Nothing was left running.

**Not tested yet:** a Chinese input method, dropping files with a real mouse, the system's folder picker, bringing the window forward, a pull
request made by real Claude in the reading view, and real Claude on a Mac.

## 9. Windows and Mac

Everything not listed here is the same code and behaves the same.

| | Windows | Mac |
|---|---|---|
| Shell in a tab | PowerShell | Your login shell, normally `zsh`, so your own PATH is loaded |
| What you install | `armstrong.exe` in `~\.local\bin` | `Armstrong.app` in Applications, and a small `armstrong` command that opens it |
| New, close, next tab | `Ctrl+Shift+T`, `Ctrl+Shift+W`, `Ctrl+Tab` | `Cmd+T`, `Cmd+W`, `Ctrl+Tab` |
| Go to a project | `Ctrl+1` to `Ctrl+9` | `Cmd+1` to `Cmd+9` |
| New window, close all windows | `Ctrl+Shift+N`, `Ctrl+Shift+Q` | `Cmd+N`, `Cmd+Q` |
| Recite | `Ctrl+Shift+R` | `Cmd+R` |
| Side chat | `Ctrl+Shift+B` | `Cmd+B` |
| The microphone | Windows' own switch for desktop apps | macOS asks once. `src-tauri/Info.plist` says why |
| Virtual desktops | Windows go back to theirs | macOS has no way to ask for that |
| Copy and paste | `Ctrl+C` with text selected, `Ctrl+V` | `Cmd+C`, `Cmd+V` |
| Paste an image | `Alt+V` | `Ctrl+V` |
| Option key | Not applicable | Acts as Meta, which Claude's shortcuts need |
| What draws the screen | WebView2, part of Windows | WebKit, part of macOS |
| What was open last time | `%APPDATA%\Armstrong\` | `~/Library/Application Support/Armstrong/` |
| Removed sessions go to | Recycle Bin | Trash |

Claude keeps its settings, skills and conversations in `~/.claude` on both. Armstrong never touches your
Claude login.

The version is written once, in `package.json`. The program, the label at the top right and a test that
checks `FEATURES.md` all read it from there.

## 10. Building it

What belongs to one system sits apart:

| | Windows | Mac |
|---|---|---|
| Code | `src-tauri/src/platform/windows.rs` | `src-tauri/src/platform/macos.rs` |
| Build settings | `src-tauri/tauri.windows.conf.json` | `src-tauri/tauri.macos.conf.json` |
| Install | `installers/windows/install.ps1` | `installers/mac/install.sh` |
| Automatic build | `.github/workflows/windows.yml` | `.github/workflows/mac.yml` |
| Download | `Armstrong-windows.zip` | `Armstrong-mac.zip` |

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

The Mac version is not signed with a paid Apple account. One that was downloaded with a browser has to be allowed
the first time, in System Settings, Privacy & Security.
