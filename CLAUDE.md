# Armstrong

A desktop program (Tauri 2, Rust, React) for Windows and Mac that runs real shells with real Claude
Code in tabs. `SPEC.md` is how it works, `PLAN.md` the order of work, `FEATURES.md` what it does.

- Every change the user asks for updates `FEATURES.md` in the same commit: the feature's row and a line
  under Changes. Mark a system "works" only after it was tried there.
- The version is written in `package.json` only. A fix raises the last number, a feature the middle one.
- Anything that differs between Windows and Mac goes in `src-tauri/src/platform/`. Anything that reads
  Claude's own files goes in `src-tauri/src/claude/`.
- Never edit the user's Claude settings. Per-session choices go through `--settings`.
- Use nothing from canvas-ide outside this folder. It will be moved out later.
- Write documents in plain, short words.
