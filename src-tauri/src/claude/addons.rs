//! Your own skills and plugins. The ones that come with Claude are left out.

use super::skills_folder::{same, skills_in};
use super::{config_dir, counts_file, home};
use crate::platform;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Addon {
    /// What switches it in Claude's settings: the name of a skill's folder, a plugin's id, or a
    /// plugin's folder.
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
    /// Why the chosen global skills are not here, if so.
    skills_trouble: Option<String>,
}

fn json(path: &Path) -> Value {
    fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

pub fn list(cwd: &Path, plugin_folders: &[String], skills_folder: Option<&Path>) -> Addons {
    let counts = json(&counts_file());
    let uses = |kind: &str, key: &str| counts[kind][key]["usageCount"].as_u64().unwrap_or(0);

    let mut skills = skills(cwd, skills_folder);
    for s in &mut skills {
        s.uses = uses("skillUsage", &s.key).max(uses("skillUsage", &s.name));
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
    let skills_trouble = skills_folder
        .filter(|f| !f.is_dir())
        .map(|f| format!("The global skills folder is not there: {}", f.display()));
    Addons { skills, plugins, folders, trouble, skills_trouble }
}

/// Skills and commands of yours and of the project. When two have the same key, the first one found
/// is the one Claude uses.
fn skills(cwd: &Path, skills_folder: Option<&Path>) -> Vec<Addon> {
    let mut found = BTreeMap::new();
    let mut add = |key: String, file: &Path| {
        let (own_name, about) = describe(&fs::read_to_string(file).unwrap_or_default());
        // Claude shows the name in a skill's file, and goes by the name of its folder. A command has
        // only the name of its file.
        let name = own_name.filter(|_| file.ends_with("SKILL.md")).unwrap_or_else(|| key.clone());
        found.entry(key.clone()).or_insert(Addon { key, name, about, uses: 0, on: true });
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
        for (key, file) in skills_in(&root.join("skills")) {
            add(key, &file);
        }
        commands(&root.join("commands"), "", &mut add);
    }
    for (key, file) in skills_folder.map(skills_in).unwrap_or_default() {
        add(key, &file);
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

/// What Claude said about its plugins, and what these files said at the time.
struct Answer {
    files: Vec<Option<Vec<u8>>>,
    at: Instant,
    plugins: Result<Vec<Addon>, String>,
}

/// Installed plugins. Asking Claude takes about a second, so it is only asked again when one of its
/// files has changed, or after a while.
fn installed(cwd: &Path) -> Result<Vec<Addon>, String> {
    static ANSWERS: Mutex<BTreeMap<PathBuf, Answer>> = Mutex::new(BTreeMap::new());
    let files = [
        config_dir().join("plugins").join("installed_plugins.json"),
        config_dir().join("settings.json"),
        cwd.join(".claude").join("settings.json"),
        cwd.join(".claude").join("settings.local.json"),
    ]
    .map(|f| fs::read(f).ok())
    .to_vec();
    let mut answers = ANSWERS.lock().unwrap();
    if let Some(a) = answers.get(cwd) {
        let good_for = Duration::from_secs(if a.plugins.is_ok() { 600 } else { 30 });
        if a.files == files && a.at.elapsed() < good_for {
            return a.plugins.clone();
        }
    }
    let plugins = ask_claude(cwd);
    answers.insert(cwd.into(), Answer { files, at: Instant::now(), plugins: plugins.clone() });
    plugins
}

fn ask_claude(cwd: &Path) -> Result<Vec<Addon>, String> {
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
            // Claude keeps the project's path as it was typed, so `onedrive` can be `OneDrive` here.
            let elsewhere = p["scope"] != "user"
                && p["enabled"] != true
                && p["projectPath"].as_str().is_some_and(|d| !cwd.ancestors().any(|up| up == Path::new(d) || same(up, Path::new(d))));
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
            json!({ "id": "c@m", "scope": "project", "enabled": false, "projectPath": "/there" }),
            json!({ "id": "d@m", "scope": "project", "enabled": false, "projectPath": "/here" }),
        ];
        let found = yours(&all, Path::new("/here/inside"));
        assert_eq!(found.iter().map(|a| (a.name.as_str(), a.on)).collect::<Vec<_>>(), [("a", true), ("d", false)]);
    }

    /// A folder for one test, gone afterwards.
    struct Place(PathBuf);
    impl Place {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("Armstrong-Test-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn skill(&self, at: &str, text: &str) {
            let dir = self.0.join(at);
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("SKILL.md"), text).unwrap();
        }
    }
    impl Drop for Place {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_project_is_the_same_however_it_is_spelled() {
        let place = Place::new();
        let typed = if cfg!(windows) {
            PathBuf::from(place.0.to_string_lossy().to_uppercase())
        } else {
            let link = place.0.join("link");
            crate::platform::link_folder(&place.0, &link).unwrap();
            link
        };
        let all = [json!({ "id": "a@m", "scope": "project", "enabled": false, "projectPath": typed })];
        assert_eq!(yours(&all, &place.0).len(), 1);
        assert_eq!(yours(&all, &std::env::temp_dir()).len(), 0);
    }

    #[test]
    fn a_skill_goes_by_its_folder() {
        let place = Place::new();
        place.skill("project/.claude/skills/tidy-up", "---\nname: Tidy\ndescription: in the project\n---\n");
        place.skill("mine/tidy-up", "---\ndescription: a second one\n---\n");
        place.skill("mine/write-up", "---\nname: Writer\n---\n");
        fs::create_dir_all(place.0.join("project/.claude/commands/git")).unwrap();
        fs::write(place.0.join("project/.claude/commands/git/push.md"), "---\nname: other\n---\n").unwrap();
        let found = skills(&place.0.join("project"), Some(&place.0.join("mine")));
        let find = |key: &str| found.iter().find(|a| a.key == key).map(|a| (a.name.as_str(), a.about.as_str()));
        assert_eq!(find("tidy-up"), Some(("Tidy", "in the project")));
        assert_eq!(find("write-up"), Some(("Writer", "")));
        assert_eq!(find("git:push"), Some(("git:push", "")));
    }
}
