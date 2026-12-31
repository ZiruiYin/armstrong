//! Which sessions are running right now, what they are doing, and in which tab.

use super::{config_dir, sessions};
use crate::platform;
use crate::procs::{Procs, end_now};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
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
    /// The number of a session in the background, to stop it by.
    pub job_id: Option<String>,
    /// This Claude's own session went to the background, and it only shows that one now. What it says of itself is
    /// from before that.
    #[serde(skip_serializing)]
    parked_job_id: Option<String>,
    /// The Armstrong tab it runs in, or nothing when it runs in another terminal.
    #[serde(default, skip_deserializing)]
    pub tab_id: Option<String>,
    /// It went to the background in this tab, where something else runs now. It stops when the tab closes.
    #[serde(default, skip_deserializing)]
    pub behind: Option<String>,
    /// Which session it was before it went to the background.
    #[serde(default, skip_deserializing)]
    pub was: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct Now {
    pub live: Vec<Live>,
    /// Tabs whose shell shows its prompt, because Claude was left or never started.
    pub prompts: Vec<String>,
}

/// A session in the background that has to stop.
pub struct Job {
    id: String,
    program: Option<Program>,
}

/// Its number, and when it began. A number alone may be somebody else's by now.
type Program = (u32, u64);

/// Stop these, and return when they are gone. The conversations are kept.
pub fn stop(jobs: &[Job]) {
    std::thread::scope(|s| {
        for job in jobs {
            s.spawn(|| platform::tell_claude(&["stop", &job.id], Duration::from_secs(15)));
        }
    });
    let programs: Vec<Program> = jobs.iter().filter_map(|j| j.program).collect();
    let left = || -> Vec<u32> {
        let now = Procs::only(&programs.iter().map(|p| p.0).collect::<Vec<_>>());
        programs.iter().filter(|(pid, began)| now.still_runs(*pid, *began)).map(|p| p.0).collect()
    };
    let start = Instant::now();
    while !left().is_empty() && start.elapsed() < Duration::from_secs(3) {
        std::thread::sleep(Duration::from_millis(40));
    }
    end_now(&left());
}

/// What the conversation files say about sessions in the background.
struct Files<'a> {
    /// Something was said in this session.
    began: &'a dyn Fn(&str) -> bool,
    /// The session that this one went on in.
    went_on: &'a dyn Fn(&str) -> Option<String>,
}

#[derive(Default)]
pub struct Watcher {
    homes: HashMap<(u32, u64), Option<String>>,
    asked: Option<(Instant, Vec<Live>)>,
    /// What each file said when it could be read.
    said: HashMap<PathBuf, Live>,
    /// The session of the Claude in each tab, and whether that Claude is still there.
    fronts: HashMap<String, (String, bool)>,
    /// What went to the background in each tab, by its number: the session, once it was seen, and its program as long
    /// as that runs.
    jobs: HashMap<String, BTreeMap<String, Option<(String, Option<Program>)>>>,
    /// Sessions in the background in which something was said.
    begun: HashSet<String>,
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
        let taken: HashSet<String> = all.iter().filter_map(|l| l.tab_id.clone()).collect();
        let files = Files { began: &sessions::began, went_on: &|id| sessions::went_on(id).map(|(next, _)| next) };
        self.follow(&mut all, shells.values(), &files);
        // Claude asks some things, such as whether you trust a folder, before it reports itself.
        let mut prompts: Vec<String> = shells
            .iter()
            .filter(|(_, tab)| !taken.contains(*tab))
            .filter(|(pid, _)| now.get_or_insert_with(Procs::now).idle(**pid))
            .map(|(_, tab)| tab.clone())
            .collect();
        prompts.sort();
        Now { live: all, prompts }
    }

    /// A session that goes to the background runs on under a program of Claude's own, and not below the shell of its
    /// tab. The tab goes along with it.
    fn follow<'a>(&mut self, all: &mut Vec<Live>, tabs: impl Iterator<Item = &'a String>, files: &Files) {
        for tab in tabs {
            let front = all.iter().position(|l| l.tab_id.as_ref() == Some(tab));
            let number = match front {
                Some(i) => {
                    self.fronts.insert(tab.clone(), (all[i].session_id.clone(), true));
                    // With ← in an empty box, Claude stays, and says which one it shows.
                    all[i].parked_job_id.clone()
                }
                // With /background it leaves. Only the conversation says where it went.
                None => self.fronts.get_mut(tab).and_then(|(session, there)| {
                    *there = false;
                    if !all.iter().any(|l| l.job_id.is_some() && l.tab_id.is_none()) {
                        return None;
                    }
                    let next = (files.went_on)(session)?;
                    all.iter().find(|l| l.session_id == next)?.job_id.clone()
                }),
            };
            let (Some(number), Some((was, _))) = (number, self.fronts.get(tab)) else { continue };
            let job = all.iter().position(|l| l.job_id.as_ref() == Some(&number));
            let met = self.jobs.entry(tab.clone()).or_default().entry(number).or_default();
            if let Some(j) = job {
                *met = Some((all[j].session_id.clone(), None));
            }
            let Some(at) = job.or(front) else { continue };
            if let Some((session, _)) = met {
                if job.is_none() {
                    all[at].status = "idle".into(); // It has ended.
                }
                // Until something is said there, only the earlier one can be brought back.
                if self.begun.contains(session) || (files.began)(session) {
                    self.begun.insert(session.clone());
                    all[at].session_id = session.clone();
                    all[at].was = Some(was.clone());
                } else {
                    all[at].session_id = was.clone();
                }
            }
            all[at].tab_id = Some(tab.clone());
            if let Some(i) = front.filter(|&i| i != at) {
                all.remove(i);
            }
        }
        for (number, met) in self.jobs.values_mut().flatten() {
            if let Some((_, program)) = met {
                *program = all.iter().find(|l| l.job_id.as_ref() == Some(number)).map(|l| (l.pid, l.started_at));
            }
        }
        for live in all.iter_mut().filter(|l| l.tab_id.is_none()) {
            let Some(number) = &live.job_id else { continue };
            live.behind = self.jobs.iter().find(|(_, jobs)| jobs.contains_key(number)).map(|(tab, _)| tab.clone());
        }
    }

    /// This tab closes. Gives back what it has in the background, because that has to stop too.
    pub fn leave(&mut self, tab: &str) -> Vec<Job> {
        let all = self.jobs.remove(tab).unwrap_or_default();
        let none = all.is_empty();
        // One that was seen, and does not run any more, has ended by itself.
        let running = |(id, met): (String, Option<(String, Option<Program>)>)| match met {
            Some((_, None)) => None,
            met => Some(Job { id, program: met.and_then(|m| m.1) }),
        };
        let mut jobs: Vec<Job> = all.into_iter().filter_map(running).collect();
        // It went there a moment ago, and does not say so itself yet. Its number is how its session begins.
        if let Some((session, false)) = self.fronts.remove(tab)
            && none
            && let Some((next, true)) = sessions::went_on(&session)
        {
            jobs.push(Job { id: next[..8].into(), program: None });
        }
        jobs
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

    /// What is running, each as "session status tab". `began` are the sessions in which something was said.
    fn seen(watcher: &mut Watcher, notes: &[serde_json::Value], tab_of: &[u32], began: &[&str], went_on: Option<&str>) -> Vec<String> {
        let mut all: Vec<Live> = notes.iter().map(|n| serde_json::from_value(n.clone()).unwrap()).collect();
        for live in all.iter_mut().filter(|l| tab_of.contains(&l.pid)) {
            live.tab_id = Some("tab".into());
        }
        let files = Files { began: &|id| began.contains(&id), went_on: &|_| went_on.map(Into::into) };
        watcher.follow(&mut all, ["tab".to_string()].iter(), &files);
        let place = |l: &Live| l.tab_id.clone().or(l.behind.as_ref().map(|t| format!("behind {t}"))).unwrap_or("elsewhere".into());
        all.iter().map(|l| format!("{} {} {}", l.session_id, l.status, place(l))).collect()
    }
    fn note(pid: u32, session: &str, status: &str, more: serde_json::Value) -> serde_json::Value {
        let mut note = serde_json::json!({ "pid": pid, "sessionId": session, "status": status });
        note.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        note
    }

    #[test]
    fn a_tab_goes_along_to_the_background() {
        use serde_json::json;
        let mut w = Watcher::default();
        let front = |status| note(1, "old", status, json!({ "parkedJobId": "n" }));
        let job = |status| note(2, "new", status, json!({ "jobId": "n" }));
        let other = note(3, "spare", "busy", json!({ "jobId": "s" }));
        assert_eq!(seen(&mut w, &[note(1, "old", "busy", json!({}))], &[1], &[], None), ["old busy tab"]);
        // Until it runs there, Claude in the tab says what it was doing. It never says anything else after that.
        assert_eq!(seen(&mut w, &[front("busy")], &[1], &[], None), ["old busy tab"]);
        assert_eq!(seen(&mut w, &[front("idle"), job("busy"), other.clone()], &[1], &[], None), ["old busy tab", "spare busy elsewhere"]);
        assert_eq!(seen(&mut w, &[front("idle"), job("busy")], &[1], &["new"], None), ["new busy tab"]);
        assert_eq!(seen(&mut w, &[front("busy"), job("waiting")], &[1], &["new"], None), ["new waiting tab"]);
        assert_eq!(seen(&mut w, &[front("busy")], &[1], &["new"], None), ["new idle tab"]);
        // Another Claude in the same tab: the first one is behind it now.
        assert_eq!(seen(&mut w, &[note(4, "next", "idle", json!({})), job("busy")], &[4], &["new"], None), ["next idle tab", "new busy behind tab"]);
        let jobs = w.leave("tab");
        assert_eq!(jobs.iter().map(|j| (j.id.as_str(), j.program)).collect::<Vec<_>>(), [("n", Some((2, 0)))]);
        assert!(w.leave("tab").is_empty());
        // One that was not seen there yet has to stop too. One that has ended does not, and its number is let go.
        seen(&mut w, &[front("busy")], &[1], &[], None);
        assert_eq!(w.leave("tab").iter().map(|j| (j.id.as_str(), j.program)).collect::<Vec<_>>(), [("n", None)]);
        seen(&mut w, &[front("idle"), job("busy")], &[1], &["new"], None);
        seen(&mut w, &[front("idle")], &[1], &["new"], None);
        assert!(w.leave("tab").is_empty());
    }

    #[test]
    fn a_tab_goes_along_when_claude_leaves_for_the_background() {
        use serde_json::json;
        let mut w = Watcher::default();
        let job = note(2, "new", "busy", json!({ "jobId": "n" }));
        // Not one that has nothing to do with this tab.
        assert_eq!(seen(&mut w, std::slice::from_ref(&job), &[], &["new"], Some("new")), ["new busy elsewhere"]);
        seen(&mut w, &[note(1, "old", "idle", json!({}))], &[1], &[], None);
        assert_eq!(seen(&mut w, std::slice::from_ref(&job), &[], &["new"], None), ["new busy elsewhere"]);
        assert_eq!(seen(&mut w, &[job], &[], &["new"], Some("new")), ["new busy tab"]);
        assert_eq!(w.leave("tab").len(), 1);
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
