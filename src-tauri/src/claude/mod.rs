//! Everything that reads Claude's own files. Some of them are not official and may change when
//! Claude updates, so nothing outside this folder knows what they look like.

pub mod addons;
pub mod live;
pub mod sessions;
pub mod skills_folder;
pub mod start;

use std::env;
use std::path::PathBuf;

fn home() -> PathBuf {
    dirs::home_dir().unwrap_or_default()
}

/// The folder with Claude's settings, skills and conversations.
fn config_dir() -> PathBuf {
    env::var_os("CLAUDE_CONFIG_DIR").map_or_else(|| home().join(".claude"), PathBuf::from)
}

/// Claude's file with usage counts.
fn counts_file() -> PathBuf {
    env::var_os("CLAUDE_CONFIG_DIR")
        .map_or_else(home, PathBuf::from)
        .join(".claude.json")
}
