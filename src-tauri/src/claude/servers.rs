//! Your MCP servers: programs, or places online, that give Claude more tools.
//!
//! `claude mcp list` starts every server to see if it works, so the list comes from Claude's files
//! instead. A server that comes inside a plugin is switched with its plugin, and is left out.

use super::addons::{Addon, json};
use super::sessions::real;
use super::{repository, settings_files};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// `notes` is what is in `.claude.json`. A server that is not `on` was switched off in Claude itself,
/// and a session's own settings cannot bring it back.
pub fn list(notes: &Value, cwd: &Path) -> Vec<Addon> {
    let cwd: &Path = &cwd.components().collect::<PathBuf>(); // Without a slash at the end.
    let project = project(notes, cwd);
    let settings = settings_files(cwd).map(|f| json(&f));
    let refused = |name: &str| {
        settings.iter().chain([project]).any(|s| has(&s["disabledMcpjsonServers"], |n| n == name))
    };
    let off = |name: &str| {
        has(&project["disabledMcpServers"], |n| n == name)
            || settings.iter().any(|s| has(&s["deniedMcpServers"], |n| n["serverName"] == name))
    };

    let mut found = BTreeMap::new();
    let mut add = |servers: &Value, whose: &str, shared: bool| {
        for (name, how) in servers.as_object().into_iter().flatten() {
            found.entry(name.clone()).or_insert_with(|| Addon {
                key: name.clone(),
                name: name.clone(),
                about: format!("{whose} {}", place(how)),
                uses: 0,
                on: !off(name) && !(shared && refused(name)),
            });
        }
    };
    // When two have the same name, Claude uses the first of these.
    add(&project["mcpServers"], "Yours, in this project.", false);
    for dir in cwd.ancestors() {
        add(&json(&dir.join(".mcp.json"))["mcpServers"], "Comes with this project.", true);
    }
    add(&notes["mcpServers"], "Yours, in every project.", false);
    found.into_values().collect()
}

fn has(list: &Value, is: impl Fn(&Value) -> bool) -> bool {
    list.as_array().is_some_and(|all| all.iter().any(is))
}

/// What Claude keeps about a project. It goes by the repository's folder, spelled the way it was
/// typed, or the way a link leads.
fn project<'a>(notes: &'a Value, cwd: &Path) -> &'a Value {
    let typed = repository(cwd).to_string_lossy().into_owned();
    let leads_to = real(&typed);
    [Some(typed), leads_to]
        .into_iter()
        .flatten()
        .find_map(|path| notes["projects"].get(path.replace('\\', "/")))
        .unwrap_or(&Value::Null)
}

/// Only where it runs. The whole command or address can hold a password.
fn place(how: &Value) -> String {
    let Some(url) = how["url"].as_str() else { return "Runs on this computer.".into() };
    let after = url.split_once("://").map_or(url, |(_, rest)| rest);
    let host = after.split(['/', '?', '#']).next().unwrap_or_default();
    format!("Online, at {}.", host.rsplit('@').next().unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    #[test]
    fn finds_servers_where_claude_does() {
        let dir = std::env::temp_dir().join(format!("armstrong-test-{}", uuid::Uuid::new_v4()));
        let (repo, sub) = (dir.join("repo"), dir.join("repo").join("sub"));
        fs::create_dir_all(repo.join(".git")).unwrap();
        fs::create_dir_all(sub.join(".claude")).unwrap();
        fs::write(repo.join(".mcp.json"), json!({ "mcpServers": { "shared": {}, "refused": {}, "twice": {} } }).to_string()).unwrap();
        fs::write(sub.join(".claude").join("settings.local.json"), json!({ "disabledMcpjsonServers": ["refused"] }).to_string()).unwrap();
        let notes = json!({
            "mcpServers": {
                "everywhere": { "command": "npx", "args": ["--token", "secret"] },
                "online": { "type": "http", "url": "https://me:secret@mcp.example.com/a?key=secret" },
                "paused": {},
                "twice": {}
            },
            "projects": {
                repo.to_string_lossy().replace('\\', "/"): {
                    "mcpServers": { "only-here": {}, "twice": {} },
                    "disabledMcpServers": ["paused"]
                },
                "/elsewhere": { "mcpServers": { "not-here": {} }, "disabledMcpServers": ["everywhere"] }
            }
        });

        let found = list(&notes, &sub.join(""));
        let names: Vec<_> = found.iter().map(|a| (a.name.as_str(), a.on)).collect();
        assert_eq!(names, [
            ("everywhere", true), ("online", true), ("only-here", true), ("paused", false),
            ("refused", false), ("shared", true), ("twice", true),
        ]);
        let about = |name: &str| found.iter().find(|a| a.name == name).unwrap().about.as_str();
        assert_eq!(about("everywhere"), "Yours, in every project. Runs on this computer.");
        assert_eq!(about("online"), "Yours, in every project. Online, at mcp.example.com.");
        assert_eq!(about("twice"), "Yours, in this project. Runs on this computer.");
        assert!(!found.iter().any(|a| a.about.contains("secret")));
        assert!(list(&Value::Null, &dir).is_empty());
        fs::remove_dir_all(dir).unwrap();
    }
}
