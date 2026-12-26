//! Everything that reads Claude's own files. Some of them are not official and may change when
//! Claude updates, so nothing outside this folder knows what they look like.

pub mod addons;
pub mod history;
pub mod hooks;
pub mod live;
pub mod recite;
mod servers;
pub mod sessions;
pub mod skills_folder;
pub mod start;
pub mod talk;
mod words;
pub mod workflows;

use std::env;
use std::path::{Path, PathBuf};

fn home() -> PathBuf {
    dirs::home_dir().unwrap_or_default()
}

/// The folder with Claude's settings, skills and conversations.
fn config_dir() -> PathBuf {
    env::var_os("CLAUDE_CONFIG_DIR").map_or_else(|| home().join(".claude"), PathBuf::from)
}

/// Claude's settings in a folder: yours, the project's, and yours for that project. Later ones win.
fn settings_files(cwd: &Path) -> [PathBuf; 3] {
    let here = cwd.join(".claude");
    [config_dir().join("settings.json"), here.join("settings.json"), here.join("settings.local.json")]
}

/// The repository a folder is in, or the folder itself.
fn repository(cwd: &Path) -> &Path {
    cwd.ancestors().find(|d| d.join(".git").exists()).unwrap_or(cwd)
}

/// Claude's file with usage counts, MCP servers, and what it keeps about each project.
fn counts_file() -> PathBuf {
    env::var_os("CLAUDE_CONFIG_DIR")
        .map_or_else(home, PathBuf::from)
        .join(".claude.json")
}
