//! Everything that differs between Windows and Mac. Both files offer the same functions.

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::*;

#[cfg(not(windows))]
mod macos;
#[cfg(not(windows))]
pub use macos::*;

use crate::procs::{end_family, end_now};
use std::env;
use std::ffi::OsString;
use std::io::{self, Write};
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Questions to Claude that have no answer yet, by process number. Nothing once Armstrong is closing.
static ASKING: Mutex<Option<Vec<u32>>> = Mutex::new(Some(Vec::new()));

/// Run this, tell it `input`, and return what it printed. `began` hears its process number, to stop it with.
fn answer_of(cmd: &mut Command, input: &str, began: impl FnOnce(u32)) -> io::Result<Output> {
    let mut child = {
        let mut asking = ASKING.lock().unwrap();
        let Some(asking) = asking.as_mut() else { return Err(io::Error::other("Armstrong is closing.")) };
        let child = cmd.stdin(if input.is_empty() { Stdio::null() } else { Stdio::piped() }).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
        asking.push(child.id());
        child
    };
    let pid = child.id();
    began(pid);
    if let Some(mut to) = child.stdin.take() {
        let _ = to.write_all(input.as_bytes()); // It ends here, so the program knows that this is all.
    }
    let answer = child.wait_with_output();
    if let Some(asking) = ASKING.lock().unwrap().as_mut() {
        asking.retain(|&p| p != pid);
    }
    answer
}

/// Run Claude without a window and return what it printed.
pub fn run_claude(args: &[&str], cwd: &Path) -> io::Result<Output> {
    ask_claude(args, cwd, "", |_| ())
}

/// The same, with something for it to read. `began` hears the number to stop it with.
pub fn ask_claude(args: &[&str], cwd: &Path, input: &str, began: impl FnOnce(u32)) -> io::Result<Output> {
    answer_of(&mut claude(args, cwd), input, began)
}

/// Have Claude do something that has to be done, also while Armstrong is closing. Says whether it did.
pub fn tell_claude(args: &[&str], limit: Duration) -> bool {
    let mut cmd = claude(args, &env::temp_dir());
    let Ok(mut child) = cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() else { return false };
    let start = Instant::now();
    while start.elapsed() < limit {
        match child.try_wait() {
            Ok(None) => std::thread::sleep(Duration::from_millis(40)),
            ended => return ended.is_ok_and(|e| e.is_some_and(|status| status.success())),
        }
    }
    end_family(child.id(), end_now);
    false
}

/// Nobody waits for this answer any more. The number is the one that `ask_claude` gave.
pub fn stop_one(pid: u32) {
    end_family(pid, end_now);
}

/// Armstrong is closing: nobody waits for these answers any more, and nothing may ask again.
pub fn stop_asking() {
    let Some(asked) = ASKING.lock().unwrap().take().filter(|a| !a.is_empty()) else { return };
    asked.into_iter().for_each(|pid| end_family(pid, end_now));
}

/// What every tab is told about the terminal it runs in.
fn terminal_env() -> Vec<(OsString, OsString)> {
    let mut vars: Vec<(OsString, OsString)> = vec![
        ("COLORTERM".into(), "truecolor".into()),
        ("TERM_PROGRAM".into(), "Armstrong".into()),
    ];
    // Tests keep Claude's files in a folder of their own.
    if env::var_os("ARMSTRONG_DATA_DIR").is_some()
        && let Some(dir) = env::var_os("CLAUDE_CONFIG_DIR")
    {
        vars.push(("CLAUDE_CONFIG_DIR".into(), dir));
    }
    vars
}

/// Variables that a surrounding Claude session sets for its own children.
fn from_claude(name: &str) -> bool {
    name.starts_with("CLAUDE") || name == "AI_AGENT"
}

/// The command that starts Claude, as typed in a shell. Tests put a stand-in here.
fn claude_word() -> String {
    env::var("ARMSTRONG_CLAUDE").unwrap_or_else(|_| "claude".into())
}
