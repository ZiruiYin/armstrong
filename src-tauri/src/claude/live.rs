//! Which sessions are running right now, what they are doing, and in which tab.

use super::config_dir;
use crate::platform;
use crate::procs::Procs;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Live {
    pub pid: u32,
    pub session_id: String,
    /// "busy", "waiting" or "idle".
    pub status: String,
    pub name: Option<String>,
    /// "user" when it was typed with /rename, "auto" when Claude wrote it.
    pub name_source: Option<String>,
    pub name_since: Option<u64>,
    #[serde(default)]
    started_at: u64,
    /// The Armstrong tab it runs in, or nothing when it runs in another terminal.
    #[serde(default, skip_deserializing)]
    pub tab_id: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct Now {
    pub live: Vec<Live>,
    /// Tabs whose shell shows its prompt, because Claude was left or never started.
    pub prompts: Vec<String>,
}

impl Now {
    /// This tab was closed. Says whether anything was known about it.
    pub fn forget(&mut self, tab: &str) -> bool {
        let before = self.live.len() + self.prompts.len();
        self.live.retain(|l| l.tab_id.as_deref() != Some(tab));
        self.prompts.retain(|t| t != tab);
        self.live.len() + self.prompts.len() < before
    }
}

#[derive(Default)]
pub struct Watcher {
    homes: HashMap<(u32, u64), Option<String>>,
    asked: Option<(Instant, Vec<Live>)>,
    /// What each file said when it could be read.
    said: HashMap<PathBuf, Live>,
}

impl Watcher {
    pub fn look(&mut self, shells: &HashMap<u32, String>) -> Now {
        let mut all = self.records(!shells.is_empty());
        // A Claude that was killed leaves its file behind.
        let procs = Procs::only(&all.iter().map(|l| l.pid).collect::<Vec<_>>());
        all.retain(|l| procs.still_runs(l.pid, l.started_at));

        // A program never moves to another tab, so each is looked up once.
        self.homes.retain(|(pid, started), tab| {
            all.iter().any(|l| l.pid == *pid && l.started_at == *started)
                && tab.as_ref().is_none_or(|t| shells.values().any(|s| s == t))
        });
        let mut now = None;
        for live in &mut all {
            live.tab_id = self
                .homes
                .entry((live.pid, live.started_at))
                .or_insert_with(|| {
                    now.get_or_insert_with(Procs::now).root_of(live.pid, shells).cloned()
                })
                .clone();
            if !matches!(live.status.as_str(), "waiting" | "idle") {
                live.status = "busy".into(); // Claude has more words for this, such as "shell".
            }
        }
        all.sort_by_key(|l| (l.started_at, l.pid));
        // Claude asks some things, such as whether you trust a folder, before it reports itself.
        let mut prompts: Vec<String> = shells
            .iter()
            .filter(|(_, tab)| !all.iter().any(|l| l.tab_id.as_ref() == Some(tab)))
            .filter(|(pid, _)| now.get_or_insert_with(Procs::now).idle(**pid))
            .map(|(_, tab)| tab.clone())
            .collect();
        prompts.sort();
        Now { live: all, prompts }
    }

    /// Claude keeps a small file for each running session. If those ever change, ask Claude itself.
    fn records(&mut self, tabs_open: bool) -> Vec<Live> {
        let (files, found) = self.read(&config_dir().join("sessions"));
        if !found.is_empty() || (files == 0 && config_dir().join("sessions").is_dir()) || !tabs_open {
            return found;
        }
        if self.asked.as_ref().is_none_or(|(at, _)| at.elapsed() > Duration::from_secs(3)) {
            let answer = platform::run_claude(&["agents", "--json"], &std::env::temp_dir())
                .ok()
                .and_then(|o| serde_json::from_slice::<Vec<serde_json::Value>>(&o.stdout).ok())
                .unwrap_or_default()
                .into_iter()
                .filter_map(|v| serde_json::from_value(v).ok())
                .collect();
            self.asked = Some((Instant::now(), answer));
        }
        self.asked.as_ref().map(|(_, l)| l.clone()).unwrap_or_default()
    }

    /// How many files there are, and what they say. A file that Claude is writing at this moment is empty
    /// or half there. Its session still runs, so what it said last time counts.
    fn read(&mut self, dir: &Path) -> (usize, Vec<Live>) {
        let mut files = 0;
        let mut said = HashMap::new();
        for path in fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()) {
            if path.extension().is_none_or(|x| x != "json") {
                continue;
            }
            let text = match fs::read_to_string(&path) {
                Ok(text) => text,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(_) => String::new(),
            };
            files += 1;
            if let Some(live) = serde_json::from_str(&text).ok().or_else(|| self.said.remove(&path)) {
                said.insert(path, live);
            }
        }
        self.said = said;
        (files, self.said.values().cloned().collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_both_shapes() {
        let file = r#"{"pid":1,"sessionId":"a","cwd":"x","startedAt":5,"status":"idle","name":"N",
            "nameSource":"auto","nameSince":7,"somethingNew":{}}"#;
        let live: Live = serde_json::from_str(file).unwrap();
        assert_eq!((live.status.as_str(), live.name_since), ("idle", Some(7)));
        let answer = r#"{"pid":1,"cwd":"x","kind":"interactive","startedAt":5,"sessionId":"a","status":"busy"}"#;
        assert_eq!(serde_json::from_str::<Live>(answer).unwrap().name, None);
    }

    #[test]
    fn a_half_written_file_still_counts() {
        let dir = std::env::temp_dir().join(format!("armstrong-live-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("1.json");
        let mut watcher = Watcher::default();
        let mut look = |text: &str| {
            fs::write(&file, text).unwrap();
            watcher.read(&dir).1.iter().map(|l| l.status.clone()).collect::<Vec<_>>()
        };
        assert!(look("").is_empty());
        assert_eq!(look(r#"{"pid":1,"sessionId":"a","status":"busy"}"#), ["busy"]);
        assert_eq!(look(""), ["busy"]);
        assert_eq!(look(r#"{"pid":1,"sess"#), ["busy"]);
        assert_eq!(look(r#"{"pid":1,"sessionId":"a","status":"idle"}"#), ["idle"]);
        fs::remove_file(&file).unwrap();
        assert!(watcher.read(&dir).1.is_empty());
        fs::remove_dir_all(&dir).unwrap();
    }
}
