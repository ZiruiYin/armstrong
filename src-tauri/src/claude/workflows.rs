//! Claude's workflows: a script that starts many agents, in phases. What is planned is only in the script.
//! While it runs, Claude keeps a journal of the agents, and each agent has a conversation file of its own.
//! At the end, also when it was stopped, one file has all of it.

use super::sessions;
use super::talk::{Body, limit, model_name};
use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Phase {
    pub title: String,
    pub about: String,
}

/// What a workflow is going to do, as its script says it.
#[derive(Debug, Default, PartialEq)]
pub struct Plan {
    pub name: String,
    pub about: String,
    pub phases: Vec<Phase>,
    pub script: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Agent {
    id: String,
    label: String,
    /// The title of its phase, or nothing.
    phase: String,
    /// "doing", "done", "failed", or "stopped" before it was done.
    state: &'static str,
    model: Option<String>,
    tokens: u64,
    /// Milliseconds since 1970.
    started: u64,
    /// How long it took, once it is over.
    ms: Option<u64>,
    /// The beginning of its task and of its answer. `words` has all of them.
    asked: String,
    answered: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Flow {
    name: String,
    about: String,
    /// "doing", "done", "failed" or "stopped". Claude does not write here that a stop was a pause.
    state: &'static str,
    error: String,
    /// How long all of it took, once it is over.
    ms: Option<u64>,
    tokens: u64,
    phases: Vec<Phase>,
    agents: Vec<Agent>,
}

/// What an agent was asked to do, and its answer.
#[derive(Debug, Default, Serialize)]
pub struct Words {
    asked: String,
    answered: Option<Body>,
}

/* ---------- Before it runs ---------- */

/// From what the tool is given: the script itself, or where it is.
pub fn plan(input: &Value) -> Plan {
    let at = str_of(input, "scriptPath");
    let script = input["script"].as_str().map(str::to_string).or_else(|| script_in(at)).unwrap_or_default();
    let meta = meta_in(&script).unwrap_or_default();
    let file = at.rsplit(['/', '\\']).next().unwrap_or_default().trim_end_matches(".js");
    let name = [str_of(&meta, "name"), str_of(input, "name"), file].into_iter().find(|n| !n.is_empty()).unwrap_or_default().into();
    Plan { name, about: str_of(&meta, "description").into(), phases: phases_in(&meta["phases"]), script }
}

fn script_in(path: &str) -> Option<String> {
    let about = fs::metadata(path).ok()?;
    (about.is_file() && about.len() < 1 << 20).then(|| fs::read_to_string(path).ok())?
}

fn phases_in(list: &Value) -> Vec<Phase> {
    let one = |p: &Value| Phase { title: p.as_str().unwrap_or(str_of(p, "title")).into(), about: str_of(p, "detail").into() };
    list.as_array().into_iter().flatten().map(one).filter(|p| !p.title.is_empty()).collect()
}

/// `export const meta = {…}` at the top of a script. Claude only takes one without anything to work out in it.
fn meta_in(script: &str) -> Option<Value> {
    let rest = &script[script.find("export const meta")? + "export const meta".len()..];
    let mut reader = Literal { rest: &rest[rest.find('=')? + 1..] };
    reader.value(0)
}

/// Reads a plain JavaScript value.
struct Literal<'a> {
    rest: &'a str,
}

impl Literal<'_> {
    fn skip(&mut self) {
        loop {
            self.rest = self.rest.trim_start();
            let end = if self.rest.starts_with("//") {
                self.rest.find('\n')
            } else if self.rest.starts_with("/*") {
                self.rest.find("*/").map(|i| i + 2)
            } else {
                return;
            };
            self.rest = end.map_or("", |i| &self.rest[i..]);
        }
    }

    fn takes(&mut self, sign: char) -> bool {
        self.skip();
        let rest = self.rest.strip_prefix(sign);
        self.rest = rest.unwrap_or(self.rest);
        rest.is_some()
    }

    fn word(&mut self) -> Option<String> {
        let end = self.rest.find(|c: char| !(c.is_alphanumeric() || "_$.+-".contains(c))).unwrap_or(self.rest.len());
        let (word, rest) = self.rest.split_at(end);
        self.rest = rest;
        (!word.is_empty()).then(|| word.into())
    }

    fn text(&mut self) -> Option<String> {
        let rest = self.rest;
        let quote = rest.chars().next().filter(|c| matches!(c, '\'' | '"' | '`'))?;
        let mut letters = rest.char_indices().skip(1);
        let mut out = String::new();
        while let Some((at, c)) = letters.next() {
            if c == quote {
                self.rest = &rest[at + 1..];
                return Some(out);
            }
            if c != '\\' {
                out.push(c);
                continue;
            }
            match letters.next()?.1 {
                'n' => out.push('\n'),
                't' => out.push('\t'),
                'r' | '\n' | '\r' => {}
                kind @ ('u' | 'x') => {
                    let digits: String = letters.by_ref().take(if kind == 'x' { 2 } else { 4 }).map(|(_, c)| c).collect();
                    out.push(u32::from_str_radix(&digits, 16).ok().and_then(char::from_u32).unwrap_or('\u{fffd}'));
                }
                c => out.push(c),
            }
        }
        None
    }

    fn value(&mut self, deep: u8) -> Option<Value> {
        if deep > 20 {
            return None;
        }
        if self.takes('{') {
            let mut all = Map::new();
            while !self.takes('}') {
                let key = self.text().or_else(|| self.word())?;
                if !self.takes(':') {
                    return None;
                }
                all.insert(key, self.value(deep + 1)?);
                if !self.takes(',') && !self.rest.starts_with('}') {
                    return None;
                }
            }
            return Some(Value::Object(all));
        }
        if self.takes('[') {
            let mut all = Vec::new();
            while !self.takes(']') {
                all.push(self.value(deep + 1)?);
                if !self.takes(',') && !self.rest.starts_with(']') {
                    return None;
                }
            }
            return Some(Value::Array(all));
        }
        if let Some(text) = self.text() {
            return Some(Value::String(text));
        }
        let word = self.word()?;
        Some(serde_json::from_str(&word).unwrap_or(Value::Null))
    }
}

/* ---------- While it runs, and after ---------- */

/// How a run goes. `task` is the start that is meant: a run that goes on after a stop keeps its place, but is
/// another task, and until that is over the last file is about the time before. `since` is when that one began.
pub fn read(id: &str, run: &str, task: &str, since: u64) -> Option<Flow> {
    let folder = folder_of(id, run)?;
    let last = fs::read(folder.join("workflows").join(format!("{run}.json"))).ok();
    let over = last.and_then(|text| serde_json::from_slice::<Value>(&text).ok()).filter(|v| task.is_empty() || v["taskId"] == task);
    over.map(|v| finished(&v)).or_else(|| running(&agents_in(&folder, run), since))
}

/// Everything that one agent was asked and answered.
pub fn words(id: &str, run: &str, agent: &str) -> Option<Words> {
    let agents = agents_in(&folder_of(id, run)?, run);
    if !is_plain(agent) {
        return None;
    }
    let answered = journal(&agents).into_iter().rfind(|l| l["type"] == "result" && l["agentId"] == agent).map(|l| result(&l["result"]));
    Some(Words { asked: task_of(&agents.join(format!("agent-{agent}.jsonl"))).unwrap_or_default(), answered })
}

/// An answer: words, or data to be read as it is.
pub fn result(value: &Value) -> Body {
    match value.as_str() {
        Some(text) => Body::Words { text: limit(text.into()) },
        None => Body::Text { text: limit(format!("{value:#}")), code: true, from: None },
    }
}

/// The folder of a conversation, with the runs in it. The names come from outside, so they may not lead elsewhere.
fn folder_of(id: &str, run: &str) -> Option<PathBuf> {
    if !is_plain(run) { None } else { Some(sessions::file_of(id)?.with_extension("")) }
}

fn is_plain(name: &str) -> bool {
    !name.is_empty() && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn agents_in(folder: &Path, run: &str) -> PathBuf {
    folder.join("subagents").join("workflows").join(run)
}

fn finished(all: &Value) -> Flow {
    let state = match str_of(all, "status") {
        "completed" => "done",
        "failed" => "failed",
        _ => "stopped",
    };
    let of = |kind: &'static str| all["workflowProgress"].as_array().into_iter().flatten().filter(move |p| p["type"] == kind);
    let mut phases = phases_in(&all["phases"]);
    for title in of("workflow_phase").map(|p| str_of(p, "title")) {
        add_phase(&mut phases, title);
    }
    let agents = of("workflow_agent").map(|a| Agent {
        id: str_of(a, "agentId").into(),
        label: str_of(a, "label").into(),
        phase: str_of(a, "phaseTitle").into(),
        state: match str_of(a, "state") {
            "done" => "done",
            "error" => "failed",
            _ => "stopped",
        },
        model: model_name(str_of(a, "model")),
        tokens: a["tokens"].as_u64().unwrap_or_default(),
        started: a["startedAt"].as_u64().unwrap_or_default(),
        ms: a["durationMs"].as_u64(),
        asked: str_of(a, "promptPreview").into(),
        answered: a["error"].as_str().unwrap_or(str_of(a, "resultPreview")).into(),
    });
    let agents: Vec<Agent> = agents.collect();
    for agent in &agents {
        add_phase(&mut phases, &agent.phase);
    }
    Flow {
        name: str_of(all, "workflowName").into(),
        about: str_of(all, "summary").into(),
        state,
        error: str_of(all, "error").into(),
        ms: all["durationMs"].as_u64(),
        tokens: all["totalTokens"].as_u64().unwrap_or_default(),
        phases,
        agents,
    }
}

fn add_phase(phases: &mut Vec<Phase>, title: &str) {
    if !title.is_empty() && !phases.iter().any(|p| p.title == title) {
        phases.push(Phase { title: title.into(), about: String::new() });
    }
}

fn journal(agents: &Path) -> Vec<Value> {
    let Ok(file) = File::open(agents.join("journal.jsonl")) else { return vec![] };
    BufReader::new(file).split(b'\n').map_while(Result::ok).filter_map(|l| serde_json::from_slice(&l).ok()).collect()
}

fn running(folder: &Path, since: u64) -> Option<Flow> {
    if !folder.is_dir() {
        return None;
    }
    let mut keys: Vec<String> = Vec::new();
    let mut agents: Vec<Agent> = Vec::new();
    for line in journal(folder) {
        let id = str_of(&line, "agentId");
        match str_of(&line, "type") {
            "started" if is_plain(id) => {
                // The same work begins again after a stop, also with another agent.
                let key = str_of(&line, "key");
                if let Some(at) = (0..agents.len()).find(|i| agents[*i].id == id || (!key.is_empty() && keys[*i] == key && agents[*i].state != "done")) {
                    agents.remove(at);
                    keys.remove(at);
                }
                keys.push(key.into());
                agents.push(Agent { id: id.into(), label: str_of(&line, "label").into(), phase: str_of(&line, "phase").into(), state: "doing", ..Agent::default() });
            }
            kind @ ("result" | "failed") => {
                if let Some(agent) = agents.iter_mut().find(|a| a.id == id) {
                    agent.state = if kind == "result" { "done" } else { "failed" };
                }
            }
            _ => {}
        }
    }
    let mut flow = Flow { state: "doing", ..Flow::default() };
    for agent in &mut agents {
        let seen = Seen::of(&folder.join(format!("agent-{}.jsonl", agent.id)));
        // After a stop, it goes on in the file it had.
        agent.started = if seen.began < since && seen.wrote > since { since } else { seen.began };
        agent.ms = (agent.state != "doing").then(|| seen.wrote.saturating_sub(agent.started));
        agent.model = seen.model;
        agent.tokens = seen.tokens;
        flow.tokens += seen.tokens;
        add_phase(&mut flow.phases, &agent.phase);
    }
    flow.agents = agents;
    Some(flow)
}

/// What the file of an agent tells, as long as that has not grown.
#[derive(Clone, Default)]
struct Seen {
    len: u64,
    began: u64,
    wrote: u64,
    tokens: u64,
    model: Option<String>,
}

static SEEN: LazyLock<Mutex<HashMap<PathBuf, Seen>>> = LazyLock::new(Mutex::default);

impl Seen {
    /// The last answer is this near the end of its file, or it is looked for again when there is more.
    const END: u64 = 512 << 10;

    fn of(path: &Path) -> Self {
        let Ok(about) = path.metadata() else { return Self::default() };
        let ms = |t: std::io::Result<SystemTime>| t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
        let mut all = SEEN.lock().unwrap();
        if all.len() > 5000 {
            all.clear();
        }
        let before = all.get(path).cloned().unwrap_or_default();
        if before.len == about.len() && before.len > 0 {
            return before;
        }
        let wrote = ms(about.modified());
        let mut seen = Self { len: about.len(), began: ms(about.created()).min(wrote), wrote, ..before };
        if seen.began == 0 {
            seen.began = wrote;
        }
        if let Some((tokens, model)) = last_answer(path, seen.len) {
            seen.tokens = tokens;
            seen.model = model.or(seen.model);
        }
        all.insert(path.into(), seen.clone());
        seen
    }
}

/// How much was in the last answer, as Claude counts it, and the model.
fn last_answer(path: &Path, len: u64) -> Option<(u64, Option<String>)> {
    let mut file = File::open(path).ok()?;
    file.seek(SeekFrom::Start(len.saturating_sub(Seen::END))).ok()?;
    let mut end = Vec::new();
    file.take(Seen::END).read_to_end(&mut end).ok()?;
    end.split(|b| *b == b'\n').rev().filter(|l| l.windows(18).any(|w| w == br#""type":"assistant""#)).find_map(|line| {
        let line: Value = serde_json::from_slice(line).ok()?;
        let usage = line["message"]["usage"].as_object()?;
        let count = |key: &str| usage.get(key).and_then(Value::as_u64).unwrap_or_default();
        let tokens = count("input_tokens") + count("cache_creation_input_tokens") + count("cache_read_input_tokens");
        Some((tokens, model_name(str_of(&line["message"], "model"))))
    })
}

/// The first thing in an agent's file is its task. Claude Code puts words of its own before it, and moves it in.
fn task_of(path: &Path) -> Option<String> {
    let reader = BufReader::new(File::open(path).ok()?.take(4 << 20));
    let line: Value = reader.split(b'\n').take(40).map_while(Result::ok).filter_map(|l| serde_json::from_slice(&l).ok()).find(|v: &Value| v["type"] == "user" && v["isMeta"] != true)?;
    let content = &line["message"]["content"];
    let text = content.as_str().or_else(|| content.as_array()?.iter().find_map(|b| b["text"].as_str()))?;
    let own = text.starts_with("[Workflow harness").then(|| text.split_once("task text follows:\n")).flatten();
    Some(limit(own.map_or_else(|| text.into(), |(_, task)| task.lines().map(|l| l.strip_prefix("  ").unwrap_or(l)).collect::<Vec<_>>().join("\n"))))
}

fn str_of<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn phase(title: &str, about: &str) -> Phase {
        Phase { title: title.into(), about: about.into() }
    }

    #[test]
    fn reads_what_a_script_is_going_to_do() {
        let script = "// Counts.\nexport const meta = {\n  name: 'count-fruit', /* short */\n  \"description\": \"Counts \\\"all\\\" the fruit\\u0021\",\n  phases: [{ title: 'Look', detail: `one per fruit, isn't it` }, { title: 'Sum up', }],\n  most: -3, really: true,\n}\nphase('Look')\n";
        let plan = plan(&json!({ "script": script }));
        assert_eq!((plan.name.as_str(), plan.about.as_str()), ("count-fruit", "Counts \"all\" the fruit!"));
        assert_eq!(plan.phases, [phase("Look", "one per fruit, isn't it"), phase("Sum up", "")]);
        // Nothing that it can read. The name of the file still says something.
        let odd = super::plan(&json!({ "scriptPath": "C:\\none\\flow.js" }));
        assert_eq!((odd.name.as_str(), odd.phases.len()), ("flow", 0));
        for broken in ["export const meta = {", "export const meta = { a: 'b", "export const meta = [[[", "export const meta", "export const meta = { a b }"] {
            assert_eq!(super::plan(&json!({ "script": broken, "name": "saved" })).name, "saved");
        }
    }

    #[test]
    fn follows_the_agents_while_it_runs() {
        let dir = std::env::temp_dir().join(format!("armstrong-flow-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let lines = [
            json!({ "type": "launched" }),
            json!({ "type": "started", "key": "k1", "agentId": "a1", "label": "look:apple", "phase": "Look" }),
            json!({ "type": "started", "key": "k2", "agentId": "a2", "label": "look:pear", "phase": "Look" }),
            json!({ "type": "result", "key": "k1", "agentId": "a1", "result": { "red": true } }),
            // It was paused, and goes on with another agent.
            json!({ "type": "started", "key": "k2", "agentId": "a3", "label": "look:pear", "phase": "Look" }),
            json!({ "type": "started", "key": "k3", "agentId": "a4", "label": "sum", "phase": "Sum up" }),
            json!({ "type": "failed", "key": "k3", "agentId": "a4" }),
        ];
        fs::write(dir.join("journal.jsonl"), lines.map(|l| l.to_string()).join("\n") + "\n{\"type\":\"sta").unwrap();
        let usage = json!({ "input_tokens": 2, "cache_creation_input_tokens": 30, "cache_read_input_tokens": 400, "output_tokens": 9 });
        let told = [
            json!({ "type": "user", "message": { "content": "[Workflow harness — computed task] It says so. The computed task text follows:\n  Look at it.\n    Then say." } }),
            json!({ "type": "assistant", "message": { "model": "claude-haiku-5-5", "usage": usage } }),
        ];
        fs::write(dir.join("agent-a1.jsonl"), told.map(|l| l.to_string()).join("\n") + "\n").unwrap();
        let flow = running(&dir, 0).unwrap();
        let agents: Vec<_> = flow.agents.iter().map(|a| (a.id.as_str(), a.phase.as_str(), a.state)).collect();
        assert_eq!(agents, [("a1", "Look", "done"), ("a3", "Look", "doing"), ("a4", "Sum up", "failed")]);
        assert_eq!((flow.agents[0].tokens, flow.agents[0].model.as_deref(), flow.state), (432, Some("Haiku 5.5"), "doing"));
        assert_eq!(flow.phases, [phase("Look", ""), phase("Sum up", "")]);
        assert_eq!(task_of(&dir.join("agent-a1.jsonl")).unwrap(), "Look at it.\n  Then say.");
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(running(&dir, 0), None);
    }

    #[test]
    fn reads_how_it_ended() {
        let all = json!({
            "workflowName": "count-fruit", "summary": "Counts", "status": "killed", "durationMs": 3601, "totalTokens": 33820, "phases": [{ "title": "Look", "detail": "one per fruit" }],
            "workflowProgress": [
                { "type": "workflow_phase", "index": 1, "title": "Look" },
                { "type": "workflow_agent", "label": "look:apple", "phaseTitle": "Look", "agentId": "a1", "model": "claude-haiku-5-5", "state": "done", "tokens": 9, "durationMs": 5, "resultPreview": "red" },
                { "type": "workflow_agent", "label": "look:pear", "phaseTitle": "Look", "agentId": "a2", "state": "progress" },
                { "type": "workflow_agent", "label": "odd", "phaseTitle": "Later", "agentId": "a3", "state": "error", "error": "It broke" },
            ],
        });
        let flow = finished(&all);
        assert_eq!((flow.state, flow.ms, flow.tokens), ("stopped", Some(3601), 33820));
        assert_eq!(flow.phases, [phase("Look", "one per fruit"), phase("Later", "")]);
        assert_eq!(flow.agents.iter().map(|a| (a.state, a.answered.as_str())).collect::<Vec<_>>(), [("done", "red"), ("stopped", ""), ("failed", "It broke")]);
    }

    #[test]
    fn a_name_cannot_lead_elsewhere() {
        assert!(is_plain("wf_1b27969f-e76") && !is_plain("../x") && !is_plain("") && !is_plain("a\\b") && !is_plain("a.b"));
    }
}
