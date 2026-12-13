//! Your own skills and plugins. The ones that come with Claude are left out.

use super::{config_dir, counts_file, home};
use crate::platform;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::Path;

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Addon {
    /// What Claude calls it: a skill's name, a plugin's id, or a plugin's folder.
    pub key: String,
    pub name: String,
    pub about: String,
    uses: u64,
    /// What Claude's own settings say.
    pub on: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Addons {
    skills: Vec<Addon>,
    plugins: Vec<Addon>,
    /// Plugins loaded from a folder.
    folders: Vec<Addon>,
    /// Why the plugins could not be read, if so.
    trouble: Option<String>,
}

fn json(path: &Path) -> Value {
    fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn list(cwd: &Path, plugin_folders: &[String]) -> Addons {
    let counts = json(&counts_file());
    let uses = |kind: &str, key: &str| counts[kind][key]["usageCount"].as_u64().unwrap_or(0);

    let mut skills = skills(cwd);
    for s in &mut skills {
        s.uses = uses("skillUsage", &s.key);
    }
    let (mut plugins, trouble) = match installed(cwd) {
        Ok(p) => (p, None),
        Err(e) => (vec![], Some(e)),
    };
    for p in &mut plugins {
        p.uses = uses("pluginUsage", &p.key);
    }
    let folders: Vec<Addon> = plugin_folders
        .iter()
        .map(|f| {
            let mut addon = from_folder(f).unwrap_or_else(|_| Addon {
                key: f.clone(),
                name: Path::new(f).file_name().map_or(f.clone(), |n| n.to_string_lossy().into()),
                about: format!("Not found: {f}"),
                uses: 0,
                on: false,
            });
            addon.uses = uses("pluginUsage", &format!("{}@inline", addon.name));
            addon
        })
        .collect();

    let by_use = |a: &Addon, b: &Addon| {
        b.uses.cmp(&a.uses).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    };
    skills.sort_by(by_use);
    plugins.sort_by(by_use);
    Addons { skills, plugins, folders, trouble }
}

/// Skills and commands of yours and of the project.
fn skills(cwd: &Path) -> Vec<Addon> {
    let mut found = BTreeMap::new();
    let mut add = |name: String, file: &Path| {
        let (own_name, about) = describe(&fs::read_to_string(file).unwrap_or_default());
        let name = own_name.unwrap_or(name);
        found.entry(name.clone()).or_insert(Addon { key: name.clone(), name, about, uses: 0, on: true });
    };
    let mut roots = vec![config_dir()];
    // Claude also looks in the folders above, up to the repository's root.
    let top = cwd.ancestors().find(|d| d.join(".git").exists()).unwrap_or(cwd);
    for dir in cwd.ancestors() {
        if dir != home() {
            roots.push(dir.join(".claude"));
        }
        if dir == top {
            break;
        }
    }
    for root in roots {
        for entry in fs::read_dir(root.join("skills")).into_iter().flatten().flatten() {
            let dir = entry.path();
            // A plugin can also live in the skills folder. Claude lists that with the plugins.
            if dir.join("SKILL.md").is_file() && !dir.join(".claude-plugin").is_dir() {
                add(entry.file_name().to_string_lossy().into(), &dir.join("SKILL.md"));
            }
        }
        commands(&root.join("commands"), "", &mut add);
    }
    let mut found: Vec<Addon> = found.into_values().collect();
    for settings in [
        config_dir().join("settings.json"),
        cwd.join(".claude").join("settings.json"),
        cwd.join(".claude").join("settings.local.json"),
    ] {
        let chosen = json(&settings);
        for addon in &mut found {
            if let Some(word) = chosen["skillOverrides"][&addon.key].as_str() {
                addon.on = word != "off";
            }
        }
    }
    found
}

fn commands(dir: &Path, before: &str, add: &mut impl FnMut(String, &Path)) {
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        let Some(stem) = path.file_stem().map(|s| s.to_string_lossy().into_owned()) else { continue };
        if path.is_dir() {
            commands(&path, &format!("{before}{stem}:"), add);
        } else if path.extension().is_some_and(|x| x == "md") {
            add(format!("{before}{stem}"), &path);
        }
    }
}

/// The name and description at the top of a skill's file.
fn describe(text: &str) -> (Option<String>, String) {
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    if lines.next().map(str::trim) != Some("---") {
        return (None, String::new());
    }
    let mut fields: BTreeMap<&str, String> = BTreeMap::new();
    let mut at = "";
    for line in lines.take_while(|l| l.trim() != "---") {
        if line.starts_with([' ', '\t']) {
            let field = fields.entry(at).or_default();
            *field = format!("{field} {}", line.trim());
        } else if let Some((key, value)) = line.split_once(':') {
            at = key.trim();
            let value = value.trim();
            let folded = value.starts_with(['>', '|']) && value.len() <= 2;
            fields.insert(at, if folded { String::new() } else { value.to_string() });
        }
    }
    let mut take = |key: &str| {
        let value = fields.remove(key)?;
        let value = value.trim();
        let bare = value
            .strip_prefix('"').and_then(|v| v.strip_suffix('"'))
            .or_else(|| value.strip_prefix('\'').and_then(|v| v.strip_suffix('\'')))
            .unwrap_or(value);
        Some(bare.to_string()).filter(|v| !v.is_empty())
    };
    (take("name"), take("description").unwrap_or_default())
}

/// Installed plugins, as Claude itself lists them.
fn installed(cwd: &Path) -> Result<Vec<Addon>, String> {
    let out = platform::run_claude(&["plugin", "list", "--json"], cwd)
        .map_err(|e| format!("Claude could not be asked for its plugins: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    let all: Vec<Value> = text
        .find('[')
        .and_then(|at| serde_json::from_str(&text[at..]).ok())
        .ok_or("Claude's list of plugins could not be read.")?;
    Ok(yours(&all, cwd))
}

fn yours(all: &[Value], cwd: &Path) -> Vec<Addon> {
    let mut seen = HashSet::new();
    all.iter()
        .filter_map(|p| {
            let id = p["id"].as_str()?;
            // One plugin can be installed for you and again for a project.
            let elsewhere = p["scope"] != "user"
                && p["projectPath"].as_str().is_some_and(|d| !cwd.starts_with(Path::new(d)));
            if id.ends_with("@builtin") || elsewhere || !seen.insert(id.to_string()) {
                return None;
            }
            let manifest = p["installPath"].as_str().map_or(Value::Null, |d| manifest(Path::new(d)));
            Some(Addon {
                key: id.into(),
                name: id.split('@').next().unwrap_or(id).into(),
                about: manifest["description"].as_str().unwrap_or_default().into(),
                uses: 0,
                on: p["enabled"] == true,
            })
        })
        .collect()
}

fn manifest(dir: &Path) -> Value {
    json(&dir.join(".claude-plugin").join("plugin.json"))
}

/// A plugin that is not installed but loaded from its folder.
pub fn from_folder(dir: &str) -> Result<Addon, String> {
    let path = Path::new(dir);
    let about = manifest(path);
    let parts = ["skills", "commands", "agents", "hooks"];
    if about.is_null() && !parts.iter().any(|p| path.join(p).is_dir()) {
        return Err("That folder is not a Claude plugin. Choose the one that has “.claude-plugin” in it.".into());
    }
    let folder_name = path.file_name().map_or(dir.into(), |n| n.to_string_lossy().into_owned());
    Ok(Addon {
        key: dir.into(),
        name: about["name"].as_str().map_or(folder_name, Into::into),
        about: about["description"].as_str().unwrap_or(dir).into(),
        uses: 0,
        on: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_the_top_of_a_skill() {
        let (name, about) = describe("---\nname: x\ndescription: >\n  one\n  two: three\nother: y\n---\nbody");
        assert_eq!((name.as_deref(), about.as_str()), (Some("x"), "one two: three"));
        assert_eq!(describe("---\ndescription: \"quoted\"\n---").1, "quoted");
        assert_eq!(describe("no top"), (None, String::new()));
    }

    #[test]
    fn built_in_and_other_projects_are_left_out() {
        let all = [
            json!({ "id": "a@m", "scope": "user", "enabled": true }),
            json!({ "id": "a@m", "scope": "project", "enabled": false, "projectPath": "/here" }),
            json!({ "id": "b@builtin", "scope": "user", "enabled": true }),
            json!({ "id": "c@m", "scope": "project", "enabled": true, "projectPath": "/there" }),
        ];
        let found = yours(&all, Path::new("/here/inside"));
        assert_eq!(found.iter().map(|a| (a.name.as_str(), a.on)).collect::<Vec<_>>(), [("a", true)]);
    }
}
