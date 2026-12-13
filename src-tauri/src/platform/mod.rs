//! Everything that differs between Windows and Mac. Both files offer the same functions.

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::*;

#[cfg(not(windows))]
mod macos;
#[cfg(not(windows))]
pub use macos::*;

use std::env;
use std::ffi::OsString;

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
