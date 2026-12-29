//! What was said and done in a conversation. Claude writes it down in its own words and shapes; here it
//! becomes the few kinds of pieces that the screen can draw. The file has the whole truth, a little
//! late. What Claude reports while it works (see `hooks.rs`) comes at once, in the same pieces. Where Claude's
//! terminal has a sentence for something, that sentence is used (see `words.rs`).

use super::sessions;
use super::words::{self, Told};
use super::workflows::{self, Phase};
use serde::Serialize;
use serde_json::{Value, json};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::Path;

/// More than this of one text is not sent to the screen.
const MOST_LETTERS: usize = 400_000;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Hunk {
    old: u64,
    new: u64,
    /// Each begins with a space, a plus or a minus.
    lines: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Todo {
    /// "pending", "in_progress" or "completed".
    state: String,
    text: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Link {
    title: String,
    url: String,
}

/// What can be seen when a step is opened.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "as", rename_all = "camelCase")]
pub enum Body {
    /// Letter for letter: what a program printed, or a file. `from` is the number of its first line.
    Text { text: String, code: bool, from: Option<u64> },
    /// With headings, lists and tables.
    Words { text: String },
    Diff { file: Option<String>, parts: Vec<Hunk> },
    Todo { list: Vec<Todo> },
    Links { links: Vec<Link> },
    Answers { list: Vec<(String, String)> },
    /// In the file, on the line that begins at `at`: the picture with this number.
    Picture { at: u64, nth: usize },
    /// What a workflow is going to do.
    Phases { list: Vec<Phase> },
    /// A run of a workflow. `task` is this start of it, and `home` the conversation that has its files.
    Flow { run: String, task: String, home: String, name: String, about: String, phases: Vec<Phase> },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "as", rename_all = "camelCase")]
pub enum Said {
    Text { text: String },
    /// A long text that was pasted.
    Pasted { text: String },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Piece {
    /// Your words to Claude.
    You { said: Vec<Said>, pictures: Vec<Body> },
    /// One of Claude's commands, such as /context, and what it answered to you.
    Command { text: String },
    CommandSaid { text: String, bad: bool },
    /// A command for the shell, typed with ! before it.
    Shell { text: String },
    ShellSaid { text: String, bad: bool },
    Say { text: String },
    /// `since`: the time on the line before it.
    Think { text: String, since: String },
    /// Something Claude does, and what came of it. `no` and `wrong` are what the terminal says about this one when
    /// you say no and when it fails. Empty: what `Done` says. A `told` one is a whole sentence, with a sign as its tool,
    /// and so is a `message`, which is grey.
    Step { id: String, act: &'static str, tool: String, target: String, about: String, no: String, wrong: String, given: Vec<Body> },
    /// `refused`: by "you", by a "rule", or not. `began`: it was stopped after it began. `why` stands on a line of its
    /// own below. `agent`: the helper that this started, or let go on.
    Done { id: String, bad: bool, refused: &'static str, began: bool, short: String, why: String, body: Vec<Body>, agent: String },
    /// What a helper reported. It belongs to the step with this helper, when that does not have it itself.
    Report { agent: String, text: String },
    /// A message that waits its turn, and one that does not wait any more. From a helper: which one, and what it `said`.
    Wait { text: String, agent: String, said: String },
    Next { text: Option<String> },
    /// The conversation so far became this summary.
    Cut { text: String },
    /// Claude is done, after this long.
    Time { ms: u64 },
    Note { text: String },
    /// Something went wrong at Claude's side.
    Trouble { text: String },
    /// What happened while you were away.
    Recap { text: String },
    Link { name: String, url: String },
    /// Everything from this place in the file on was taken back, because you stopped it at once or went
    /// back to an earlier message. Claude keeps it in the file, but does not show it any more.
    Back { to: u64 },
}

impl Piece {
    /// Something that you typed.
    fn is_yours(&self) -> bool {
        matches!(self, Self::You { .. } | Self::Command { .. } | Self::Shell { .. })
    }
}

/// A part of a conversation file, and where in the file it is.
#[derive(Debug, Default, Serialize)]
pub struct Part {
    pub pieces: Vec<Piece>,
    /// Where in the file the line of each piece begins, and the time on it.
    pub places: Vec<(u64, String)>,
    pub from: u64,
    pub to: u64,
    /// The model that answered last.
    pub model: Option<String>,
    /// The file is not the one that was read before: begin again.
    pub fresh: bool,
}

/* ---------- Reading the file ---------- */

/// So many pieces are enough to begin with. The rest is read when you scroll up to it.
const ENOUGH: usize = 120;
const FIRST: u64 = 1 << 20;
/// Files can be very large, and one line can be as well.
const MOST_AT_ONCE: u64 = 96 << 20;

/// The end of a conversation, what was added `since`, or the part `before` a place in the file.
pub fn read(id: &str, since: Option<u64>, before: Option<u64>) -> Option<Part> {
    let path = sessions::file_of(id)?;
    let len = path.metadata().ok()?.len();
    match since {
        Some(since) if since <= len => Some(between(&path, since, len, true)),
        _ => {
            let mut part = last(&path, before.unwrap_or(len).min(len));
            part.fresh = since.is_some();
            Some(part)
        }
    }
}

/// The last part before `to`, with enough in it to fill a screen.
fn last(path: &Path, to: u64) -> Part {
    let mut size = FIRST;
    loop {
        let start = to.saturating_sub(size);
        let part = between(path, start, to, start == 0);
        if start == 0 || part.pieces.len() >= ENOUGH || size >= MOST_AT_ONCE {
            return part;
        }
        size *= 4;
    }
}

/// Whole lines only. The last one is still being written when it has no end yet, and the first one may
/// have begun before `from`.
fn between(path: &Path, from: u64, to: u64, whole: bool) -> Part {
    let mut part = Part { from, to: from, ..Part::default() };
    // One byte earlier shows whether a line begins exactly here.
    let start = if whole { from } else { from - 1 };
    let Ok(mut file) = File::open(path) else { return part };
    if from >= to || file.seek(SeekFrom::Start(start)).is_err() {
        return part;
    }
    let mut reader = BufReader::with_capacity(1 << 18, file.take(to - start));
    let mut at = start;
    let mut line = Vec::new();
    let mut first = !whole;
    let mut chain = Chain::default();
    let mut before: Option<String> = None;
    while matches!(reader.read_until(b'\n', &mut line), Ok(n) if n > 0) && line.ends_with(b"\n") {
        let begins = at;
        at += line.len() as u64;
        if first {
            part.from = at;
            first = false;
        } else if matters(&line)
            && let Ok(value) = serde_json::from_str::<Value>(&String::from_utf8_lossy(&line))
        {
            if let Some(model) = value["message"]["model"].as_str().filter(|_| value["isSidechain"] != true).and_then(model_name) {
                part.model = Some(model);
            }
            let mut found = pieces(&value, begins);
            for piece in &mut found {
                if let Piece::Think { since, .. } = piece {
                    *since = before.clone().unwrap_or_else(|| time_before(path, begins));
                }
            }
            if value["uuid"].is_string() && value["isSidechain"] != true {
                before = value["timestamp"].as_str().map(str::to_string);
            }
            let yours = found.iter().any(Piece::is_yours);
            // A note of Claude Code's own may stand before a command, and go on from that earlier line.
            if (yours || value["isMeta"] == true) && let Some(to) = chain.taken_back(str_of(&value, "parentUuid"), path, part.from) {
                part.pieces.push(Piece::Back { to });
            }
            chain.add(&value, yours.then_some(begins));
            part.pieces.extend(found);
            part.places.resize(part.pieces.len(), (begins, str_of(&value, "timestamp").into()));
        }
        part.to = at;
        line.clear();
    }
    part
}

/// The time on the last line before this place.
fn time_before(path: &Path, begins: u64) -> String {
    let from = begins.saturating_sub(1 << 20);
    let mut part = Vec::new();
    let read = File::open(path).and_then(|mut file| {
        file.seek(SeekFrom::Start(from))?;
        file.take(begins - from).read_to_end(&mut part)
    });
    let time = |line: &[u8]| {
        let value: Value = serde_json::from_slice(line).ok().filter(|_| matters(line))?;
        value["timestamp"].as_str().filter(|_| value["uuid"].is_string() && value["isSidechain"] != true).map(str::to_string)
    };
    read.ok().and_then(|_| part.split(|b| *b == b'\n').rev().find_map(time)).unwrap_or_default()
}

/// Every line says which one it goes on from. When your words go on from an earlier line than the last,
/// what you said in between was taken back.
#[derive(Default)]
struct Chain {
    /// The id of each line, and its place when it has your words.
    lines: Vec<(String, Option<u64>)>,
}

impl Chain {
    /// Further back than this is not looked.
    const MOST: u64 = 16 << 20;

    fn add(&mut self, line: &Value, yours: Option<u64>) {
        if let Some(id) = line["uuid"].as_str().filter(|_| line["isSidechain"] != true) {
            self.lines.push((id.into(), yours));
        }
    }

    /// The place of your first words after the line `parent`.
    fn after(&self, parent: &str) -> Option<Option<u64>> {
        let at = self.lines.iter().rposition(|(id, _)| id == parent)?;
        Some(self.lines[at + 1..].iter().find_map(|(_, yours)| *yours))
    }

    fn taken_back(&self, parent: &str, path: &Path, begins: u64) -> Option<u64> {
        if parent.is_empty() {
            return None;
        }
        if let Some(found) = self.after(parent) {
            return found;
        }
        // It goes on from a line before this part.
        let mut size = 1 << 18;
        while begins > 0 && size <= Self::MOST {
            let before = Self::of(path, begins.saturating_sub(size), begins)?;
            if let Some(found) = before.after(parent) {
                return found.or_else(|| self.lines.iter().find_map(|(_, yours)| *yours));
            }
            if begins <= size {
                break;
            }
            size *= 4;
        }
        None
    }

    fn of(path: &Path, from: u64, to: u64) -> Option<Self> {
        let mut file = File::open(path).ok()?;
        file.seek(SeekFrom::Start(from)).ok()?;
        let mut reader = BufReader::new(file.take(to - from));
        let (mut chain, mut at, mut line) = (Self::default(), from, Vec::new());
        while matches!(reader.read_until(b'\n', &mut line), Ok(n) if n > 0) {
            if matters(&line) && let Ok(value) = serde_json::from_slice::<Value>(&line) {
                let yours = pieces(&value, at).iter().any(Piece::is_yours);
                chain.add(&value, yours.then_some(at));
            }
            at += line.len() as u64;
            line.clear();
        }
        Some(chain)
    }
}

/// Most of a file is bookkeeping, in very long lines. Those say what they are at the beginning.
fn matters(line: &[u8]) -> bool {
    const KINDS: [&str; 7] = ["user", "assistant", "system", "attachment", "queue-operation", "pr-link", "summary"];
    let Some(rest) = line.strip_prefix(br#"{"type":""#) else { return true };
    KINDS.iter().any(|k| rest.starts_with(k.as_bytes()) && rest.get(k.len()) == Some(&b'"'))
}

/// A picture as the page can show it.
pub fn picture(id: &str, at: u64, nth: usize) -> Option<String> {
    let mut file = File::open(sessions::file_of(id)?).ok()?;
    file.seek(SeekFrom::Start(at)).ok()?;
    let mut line = Vec::new();
    BufReader::new(file).read_until(b'\n', &mut line).ok()?;
    let value: Value = serde_json::from_slice(&line).ok()?;
    let source = pictures_in(&value).into_iter().nth(nth)?;
    let kind = source["media_type"].as_str().or(source["type"].as_str()).filter(|k| k.starts_with("image/"))?;
    let data = source["data"].as_str().or(source["base64"].as_str())?;
    Some(format!("data:{kind};base64,{data}"))
}

/// Every picture on a line, always in the same order.
fn pictures_in(line: &Value) -> Vec<&Value> {
    let mut all = Vec::new();
    collect(&line["message"]["content"], &mut all);
    collect(&line["attachment"]["prompt"], &mut all);
    all
}

fn collect<'a>(content: &'a Value, all: &mut Vec<&'a Value>) {
    for block in content.as_array().into_iter().flatten() {
        if block["type"] == "image" {
            all.push(&block["source"]);
        }
        collect(&block["content"], all);
    }
}

fn shown_pictures(count: usize, at: u64) -> Vec<Body> {
    (0..count).map(|nth| Body::Picture { at, nth }).collect()
}

/* ---------- One line of the file ---------- */

fn pieces(line: &Value, at: u64) -> Vec<Piece> {
    if line["isSidechain"] == true {
        return vec![]; // A helper talking to itself.
    }
    let content = &line["message"]["content"];
    match line["type"].as_str() {
        Some("assistant") => from_claude(line, content),
        Some("user") if line["isCompactSummary"] == true => vec![Piece::Cut { text: text_of(content) }],
        Some("user") if line["isMeta"] == true => from_others(&line["origin"], at),
        Some("user") => from_you(line, content, at),
        Some("system") => from_system(line),
        Some("attachment") => attached(line, at),
        Some("queue-operation") => queued(line),
        Some("pr-link") => pull_request(line).into_iter().collect(),
        _ => vec![],
    }
}

fn from_claude(line: &Value, content: &Value) -> Vec<Piece> {
    let mut all = Vec::new();
    for block in content.as_array().into_iter().flatten() {
        match block["type"].as_str() {
            Some("text") => {
                let text = block["text"].as_str().unwrap_or_default().trim();
                // The last one is Claude Code's own, after an answer that was stopped. Its terminal leaves it out too.
                if text.is_empty() || text == "(no content)" || (text == "No response requested." && line["message"]["model"] == "<synthetic>") {
                    continue;
                }
                let text = text.to_string();
                all.push(if line["isApiErrorMessage"] == true { Piece::Trouble { text } } else { Piece::Say { text } });
            }
            Some("thinking") => {
                let text = block["thinking"].as_str().unwrap_or_default().trim();
                if !text.is_empty() {
                    all.push(Piece::Think { text: text.into(), since: String::new() });
                }
            }
            Some("tool_use" | "server_tool_use") if !words::is_silent(str_of(block, "name")) => {
                all.push(step(str_of(block, "id"), str_of(block, "name"), &block["input"], words::cwd_of(line)));
            }
            _ => {}
        }
    }
    all
}

/// A message from a helper, or from another session.
fn from_others(origin: &Value, at: u64) -> Vec<Piece> {
    let text = origin["handbackReportText"].as_str().filter(|_| origin["senderTaskId"].is_string());
    let report = text.map(|text| Piece::Report { agent: str_of(origin, "senderTaskId").into(), text: limit(text.into()) });
    report.into_iter().chain(words::message_from(origin).map(|t| told(t, at)).unwrap_or_default()).collect()
}

fn from_you(line: &Value, content: &Value, at: u64) -> Vec<Piece> {
    let mut all = Vec::new();
    let mut seen = 0;
    for block in content.as_array().into_iter().flatten() {
        let mut inside = Vec::new();
        collect(&block["content"], &mut inside);
        let pictures = (seen..seen + inside.len()).map(|nth| Body::Picture { at, nth }).collect();
        seen += inside.len() + usize::from(block["type"] == "image");
        if block["type"] != "tool_result" {
            continue;
        }
        all.push(done(str_of(block, "tool_use_id"), line, &line["toolUseResult"], &block["content"], block["is_error"] == true, pictures));
    }
    if all.is_empty() {
        let mut inside = Vec::new();
        collect(content, &mut inside);
        all.extend(words(&text_of(content), shown_pictures(inside.len(), at)));
    }
    all
}

/// Text in your place: your own words, or what Claude Code itself put there.
fn words(text: &str, pictures: Vec<Body>) -> Vec<Piece> {
    let text = without_tag(text, "system-reminder");
    let text = text.trim();
    if let Some(name) = inside(text, "command-name") {
        let given = inside(text, "command-args").unwrap_or_default();
        let name = if name.starts_with('/') { name.to_string() } else { format!("/{name}") };
        return vec![Piece::Command { text: format!("{name} {given}").trim_end().into() }];
    }
    for (tag, bad) in [("local-command-stdout", false), ("local-command-stderr", true)] {
        if let Some(said) = inside(text, tag) {
            let text = plain(said).trim_matches('\n').trim_end().to_string();
            let nothing = text.is_empty() || text == "(no content)";
            return if nothing { vec![] } else { vec![Piece::CommandSaid { text, bad }] };
        }
    }
    if let Some(command) = inside(text, "bash-input") {
        return vec![Piece::Shell { text: command.into() }];
    }
    if text.starts_with("<bash-stdout>") || text.starts_with("<bash-stderr>") {
        let wrong = inside(text, "bash-stderr").unwrap_or_default();
        let said = [inside(text, "bash-stdout").unwrap_or_default(), wrong].join("\n");
        return vec![Piece::ShellSaid { text: limit(plain(said.trim_matches('\n'))), bad: !wrong.is_empty() }];
    }
    if text.starts_with("<task-notification>") {
        return finished_behind(text);
    }
    // About a step, the step itself says it.
    if text.starts_with("[Request interrupted by user for tool use") {
        return vec![];
    }
    if text.starts_with("[Request interrupted by user") {
        return vec![Piece::Note { text: words::INTERRUPTED.into() }];
    }
    if (text.is_empty() && pictures.is_empty()) || text.starts_with("<local-command-caveat>") {
        return vec![];
    }
    vec![Piece::You { said: said(text), pictures }]
}

/// A whole sentence of the terminal's, with what opens from it.
fn sentence(id: String, told: Told) -> Vec<Piece> {
    let body = match (told.more.trim().is_empty(), told.words) {
        (true, _) => vec![],
        (_, true) => vec![Body::Words { text: limit(told.more) }],
        _ => vec![Body::Text { text: limit(told.more), code: false, from: None }],
    };
    let (no, wrong, about) = Default::default();
    vec![
        Piece::Step { id: id.clone(), act: if told.soft { "message" } else { "told" }, tool: told.icon.into(), target: told.text, about, no, wrong, given: vec![] },
        Piece::Done { id, bad: told.bad, refused: "", began: false, short: String::new(), why: String::new(), body, agent: String::new() },
    ]
}

fn told(told: Told, at: u64) -> Vec<Piece> {
    sentence(format!("told-{at}"), told)
}

/// Something that ran in the background is done.
fn finished_behind(text: &str) -> Vec<Piece> {
    let get = |tag| inside(text, tag).unwrap_or_default().to_string();
    let id = format!("behind-{}-{}", get("task-id"), text.len());
    let status = get("status");
    let result = get("result");
    if get("summary").starts_with("Dynamic workflow ") || text.contains("resumeFromRunId") {
        return flow_ended(id, get("task-id"), &status, &words::unescaped(&get("summary")), &result, text);
    }
    sentence(id, words::notice(text))
}

/// A workflow is over, or was paused. Claude says that only in words.
fn flow_ended(id: String, task: String, status: &str, summary: &str, result: &str, text: &str) -> Vec<Piece> {
    let state = match status {
        "completed" => "done",
        "failed" | "error" => "failed",
        _ if summary.contains("was paused by") => "paused",
        _ => "stopped",
    };
    // What the agents said may name other runs.
    let own = text.replace(result, "");
    let run = own.find("wf_").map(|at| own[at..].chars().take_while(|c| c.is_ascii_alphanumeric() || "_-".contains(*c)).collect::<String>()).unwrap_or_default();
    let about = summary.split('"').nth(1).unwrap_or(summary).to_string();
    let result = words::unescaped(result);
    let body = if state == "failed" {
        text_body(summary.split_once(" failed: ").map_or(summary, |(_, why)| why), false)
    } else if result.is_empty() {
        vec![]
    } else {
        vec![serde_json::from_str::<Value>(&result).map_or_else(|_| Body::Words { text: limit(result.clone()) }, |v| workflows::result(&v))]
    };
    let flow = Body::Flow { run, task, home: String::new(), name: String::new(), about, phases: vec![] };
    let (no, wrong, about) = Default::default();
    vec![
        Piece::Step { id: id.clone(), act: "flowend", tool: state.into(), target: words::notice(text).text, about, no, wrong, given: vec![flow] },
        Piece::Done { id, bad: state == "failed", refused: "", began: false, short: String::new(), why: String::new(), body, agent: String::new() },
    ]
}

/// Claude Code says this for you when you let a workflow go on. Its terminal does not show it.
const GOES_ON: &str = "Resume the paused workflow by calling: Workflow(";
/// And this, before a message from a helper or from another session.
const FROM_OTHERS: &str = "Another Claude session sent a message:";

/// Long texts that were pasted lie between marks of Claude's own.
pub fn said(text: &str) -> Vec<Said> {
    let mut all = Vec::new();
    let mut rest = text;
    let mut put = |part: &str| {
        if !part.trim().is_empty() {
            all.push(Said::Text { text: part.trim_matches('\n').into() });
        }
    };
    let mut pasted = Vec::new();
    while let Some(start) = rest.find("<pasted_content")
        && let Some(open) = rest[start..].find('>').map(|i| start + i + 1)
        && let Some(end) = rest[open..].find("</pasted_content").map(|i| open + i)
    {
        put(&rest[..start]);
        pasted.push(rest[open..end].trim_matches('\n').to_string());
        put("\u{0}"); // Its place, filled in below.
        rest = rest[end..].find('>').map_or("", |i| &rest[end + i + 1..]);
    }
    put(rest);
    let mut pasted = pasted.into_iter();
    for part in &mut all {
        if *part == (Said::Text { text: "\u{0}".into() })
            && let Some(text) = pasted.next()
        {
            *part = Said::Pasted { text: limit(text) };
        }
    }
    all
}

fn from_system(line: &Value) -> Vec<Piece> {
    let text = line["content"].as_str().unwrap_or_default().trim();
    if let Some(text) = words::from_system(line) {
        return vec![Piece::Note { text }];
    }
    match line["subtype"].as_str().unwrap_or_default() {
        "turn_duration" => line["durationMs"].as_u64().map(|ms| Piece::Time { ms }).into_iter().collect(),
        "away_summary" => vec![Piece::Recap { text: text.into() }],
        "local_command" => words(text, vec![]),
        "compact_boundary" | "api_error" | "stop_hook_summary" => vec![],
        _ if text.is_empty() || line["isMeta"] == true => vec![],
        _ => vec![Piece::Note { text: plain(text) }],
    }
}

fn attached(line: &Value, at: u64) -> Vec<Piece> {
    let what = &line["attachment"];
    // Given to Claude while it worked.
    if what["type"] == "queued_command" && what["origin"]["kind"] == "peer" {
        return from_others(&what["origin"], at);
    }
    if what["type"] == "queued_command" {
        let mut inside = Vec::new();
        collect(&what["prompt"], &mut inside);
        return words(&text_of(&what["prompt"]), shown_pictures(inside.len(), at));
    }
    if let Some(text) = words::from_hook(what) {
        return vec![Piece::Note { text }];
    }
    words::given(what, words::cwd_of(line)).map(|t| told(t, at)).unwrap_or_default()
}

fn queued(line: &Value) -> Vec<Piece> {
    let text = line["content"].as_str().map(str::to_string);
    // Claude Code's own notices wait in the same row. They count, or the wrong one would leave it.
    if line["operation"] != "enqueue" {
        return vec![Piece::Next { text }];
    }
    let text = text.unwrap_or_default();
    let (agent, said) = words::waits(&text).unwrap_or_default();
    vec![Piece::Wait { text, agent, said }]
}

fn pull_request(line: &Value) -> Option<Piece> {
    let url = line["prUrl"].as_str().filter(|u| u.starts_with("https://"))?;
    Some(Piece::Link { name: format!("PR #{}", line["prNumber"].as_u64()?), url: url.into() })
}

/* ---------- The steps ---------- */

/// What Claude sets out to do, in the folder `cwd`. A tool that is not in this list still gets a line, with everything
/// it was given.
pub fn step(id: &str, tool: &str, input: &Value, cwd: &str) -> Piece {
    let get = |key: &str| str_of(input, key).to_string();
    let words = |text: String| if text.trim().is_empty() { vec![] } else { vec![Body::Words { text: limit(text) }] };
    let code = |text: String| vec![Body::Text { text: limit(text), code: true, from: None }];
    let mut name = tool.to_string();
    let (act, target, about, given) = match tool {
        "Read" => {
            let from = input["offset"].as_u64().unwrap_or(1).max(1);
            let about = match (input["limit"].as_u64(), input["pages"].as_str()) {
                (_, Some(pages)) => format!("pages {pages}"),
                (Some(n), _) => format!("lines {from}-{}", (from + n).saturating_sub(1)),
                _ if from > 1 => format!("from line {from}"),
                _ => String::new(),
            };
            ("read", get("file_path"), about, vec![])
        }
        "Edit" => ("edit", get("file_path"), String::new(), vec![planned(&get("old_string"), &get("new_string"))]),
        "Write" => ("write", get("file_path"), String::new(), code(get("content"))),
        "NotebookEdit" => ("notebook", format!("{}@{}", get("notebook_path"), get("cell_id")).trim_end_matches('@').into(), String::new(), code(get("new_source"))),
        "Monitor" => ("monitor", get("description"), String::new(), text_body(&get("command"), false)),
        "TaskStop" => ("stop", String::new(), String::new(), vec![]),
        "SendMessage" => {
            name = "branch".into();
            ("told", String::new(), String::new(), words(get("message")))
        }
        "EnterPlanMode" => {
            name = "list".into();
            ("told", "Entered plan mode".into(), String::new(), vec![])
        }
        "Bash" | "PowerShell" => {
            let command = get("command");
            let long = command.contains('\n') || command.chars().count() > 100;
            let given = if long { vec![Body::Text { text: limit(command.clone()), code: false, from: None }] } else { vec![] };
            ("run", command, get("description"), given)
        }
        "Grep" | "Glob" => {
            let place = ["path", "glob", "type"].iter().map(|k| get(k)).filter(|p| !p.is_empty()).collect::<Vec<_>>().join(", ");
            (if tool == "Grep" { "search" } else { "find" }, get("pattern"), place, vec![])
        }
        "WebSearch" => ("web", get("query"), String::new(), vec![]),
        "WebFetch" => ("page", get("url"), get("prompt"), vec![]),
        "Agent" | "Task" => {
            let kind = Some(get("subagent_type")).filter(|k| !k.is_empty() && k != "general-purpose");
            ("helper", get("description"), kind.unwrap_or_else(|| "Agent".into()), words(get("prompt")))
        }
        "TodoWrite" => {
            let list = todos(&input["todos"]);
            ("todo", String::new(), doing(&list), vec![Body::Todo { list }])
        }
        "TaskCreate" => ("todo", get("subject"), String::new(), words(get("description"))),
        "TaskUpdate" => ("todo", format!("{} {}", get("taskId"), get("status")).trim().into(), get("subject"), vec![]),
        "Skill" => ("skill", get("skill"), get("args"), vec![]),
        "ExitPlanMode" => {
            let plan = get("plan");
            ("plan", heading(&plan), String::new(), words(plan))
        }
        "Workflow" => {
            let plan = workflows::plan(input);
            let mut given = if plan.phases.is_empty() { vec![] } else { vec![Body::Phases { list: plan.phases }] };
            if !plan.script.is_empty() {
                given.extend(code(plan.script));
            }
            ("flow", plan.name, plan.about, given)
        }
        "AskUserQuestion" => {
            let all = input["questions"].as_array().map(Vec::as_slice).unwrap_or_default();
            let choices = |q: &Value| format!("({})", q["options"].as_array().into_iter().flatten().map(|o| str_of(o, "label")).collect::<Vec<_>>().join(" / "));
            let list = all.iter().map(|q| format!("· {} {}", str_of(q, "question"), choices(q))).collect::<Vec<_>>().join("\n");
            let first = all.first().unwrap_or(&Value::Null);
            ("ask", str_of(first, "question").into(), choices(first), if all.len() > 1 { text_body(&list, false) } else { vec![] })
        }
        _ => {
            let mut about = String::new();
            let act = match tool.strip_prefix("mcp__").and_then(|rest| rest.split_once("__")) {
                Some((server, own)) => {
                    name = own.into();
                    about = server.into();
                    "mcp"
                }
                None => "other",
            };
            let all = listed(input);
            let given = if all.is_empty() { vec![] } else { vec![Body::Text { text: limit(all), code: false, from: None }] };
            (act, first_words(input), about, given)
        }
    };
    let (no, wrong) = words::own_words(tool, input, cwd);
    Piece::Step { id: id.into(), act, tool: name, target, about, no, wrong, given }
}

/// What came of a step. `line` is where it is told, `result` what the tool gave to Claude Code, and `content` what
/// Claude read.
pub fn done(id: &str, line: &Value, result: &Value, content: &Value, failed: bool, pictures: Vec<Body>) -> Piece {
    let text = plain(&text_of(content));
    let Came { bad, refused, began, short, why, mut body } = if failed { went_wrong(line, &text) } else { went_well(line, result, text) };
    // The picture a step gave is the point of it.
    if !pictures.is_empty() {
        body.retain(|b| !matches!(b, Body::Text { text, .. } if text.trim().is_empty()));
        body.extend(pictures);
    }
    let agent = result["agentId"].as_str().or(result["resumedAgentId"].as_str()).unwrap_or_default().into();
    Piece::Done { id: id.into(), bad, refused, began, short, why, body, agent }
}

#[derive(Default)]
struct Came {
    bad: bool,
    refused: &'static str,
    began: bool,
    short: String,
    why: String,
    body: Vec<Body>,
}

fn well(short: impl Into<String>, body: Vec<Body>) -> Came {
    Came { short: short.into(), body, ..Came::default() }
}

fn went_wrong(line: &Value, text: &str) -> Came {
    let text = inside(text, "tool_use_error").unwrap_or(text).trim();
    if let Some(no) = words::refused(line, text) {
        let said = text.split_once("the user said:").map(|(_, said)| said.trim()).filter(|s| !s.is_empty());
        let body = if no.yours { said.map(|s| Body::Words { text: s.into() }).into_iter().collect() } else { text_body(text, false) };
        return Came { refused: if no.yours { "you" } else { "rule" }, began: no.began, short: no.short, why: no.why, body, ..Came::default() };
    }
    let text = text.strip_prefix("Error: ").unwrap_or(text);
    let (first, rest) = text.split_once('\n').unwrap_or((text, ""));
    let all = if first.starts_with("Exit code ") { rest } else if first == text && first.chars().count() <= 90 { "" } else { text };
    Came { bad: true, ..well(format!("Error: {}", first.trim_end()), text_body(all.trim_matches('\n'), false)) }
}

fn went_well(line: &Value, result: &Value, text: String) -> Came {
    let cwd = words::cwd_of(line);
    let has = |key: &str| !result[key].is_null();
    let get = |key: &str| str_of(result, key).to_string();
    let written = |text: String| if text.trim().is_empty() { vec![] } else { vec![Body::Words { text: limit(text) }] };
    if let Some(run) = result["runId"].as_str().filter(|r| r.starts_with("wf_")) {
        // The agents write in the folder of this conversation. A copy of it still names the first one.
        let home = str_of(result, "transcriptDir").rsplit(['/', '\\']).skip_while(|p| *p != "subagents").nth(1).unwrap_or_default().into();
        let phases = workflows::plan(result).phases;
        return well("", vec![Body::Flow { run: run.into(), task: get("taskId"), home, name: get("workflowName"), about: get("summary"), phases }]);
    }
    if let Some(parts) = result["structuredPatch"].as_array() {
        if parts.is_empty() {
            // A new file: the step itself has what is in it.
            return well(if has("content") { words::wrote(result, cwd) } else { String::new() }, vec![]);
        }
        let signs = |sign: char| parts.iter().flat_map(|p| p["lines"].as_array().into_iter().flatten()).filter(|l| l.as_str().is_some_and(|l| l.starts_with(sign))).count();
        return well(words::changed(signs('+'), signs('-')), vec![diff(None, &result["structuredPatch"])]);
    }
    if has("notebook_path") && result["edit_mode"] == "replace" {
        return well(format!("Updated cell {}", get("cell_id")), vec![]);
    }
    if has("stdout") || has("stderr") {
        return ran(result);
    }
    if has("file") {
        return read_file(result);
    }
    if has("answers") {
        let list = result["answers"].as_object().into_iter().flatten().map(|(q, a)| (q.clone(), a.as_str().map_or_else(|| a.to_string(), str::to_string)));
        return well("", vec![Body::Answers { list: list.collect() }]);
    }
    if let Some(plan) = result["plan"].as_str() {
        let why = result["filePath"].as_str().map(|p| format!("Plan saved to: {}", words::place(p, cwd))).unwrap_or_default();
        return Came { why, ..well("", vec![Body::Words { text: plan.into() }]) };
    }
    if has("newTodos") {
        let list = todos(&result["newTodos"]);
        let finished = list.iter().filter(|t| t.state == "completed").count();
        return well(format!("{finished} of {} done", list.len()), vec![Body::Todo { list }]);
    }
    if has("filenames") || has("numFiles") {
        return found(result, &text);
    }
    if result["isAsync"] == true {
        return well("Backgrounded agent", vec![]);
    }
    if has("taskId") && let Some(short) = words::watches(result) {
        return well(short, vec![]);
    }
    if has("task_id") && has("task_type") && has("command") {
        let command = get("command");
        return well(words::stopped(&command), if command.lines().count() > 2 { text_body(&command, false) } else { vec![] });
    }
    if has("backgroundTaskId") {
        return well("Running in the background", vec![]);
    }
    if has("totalToolUseCount") {
        return well(words::helped(result), written(words::report(result)));
    }
    if let Some(all) = result["results"].as_array() {
        let links: Vec<Link> = all
            .iter()
            .flat_map(|r| r["content"].as_array().into_iter().flatten())
            .filter_map(|l| Some(Link { title: l["title"].as_str()?.into(), url: l["url"].as_str().filter(|u| u.starts_with("http"))?.into() }))
            .collect();
        let said = all.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("\n\n");
        return well(words::searched(result).unwrap_or_default(), [written(said), vec![Body::Links { links }]].concat());
    }
    if has("url") && result["result"].is_string() {
        return well(words::fetched(result).unwrap_or_default(), written(get("result")));
    }
    if has("commandName") {
        return well("Loaded skill", vec![]);
    }
    if str_of(result, "message").starts_with("Entered plan mode") {
        return Came { why: "Claude is exploring and planning an approach.".into(), ..Came::default() };
    }
    if let Some(message) = result["message"].as_str().filter(|_| result["success"] == true) {
        return well(message, vec![]);
    }
    // Anything else: what Claude read, or else what the tool gave.
    let text = if !text.trim().is_empty() {
        text
    } else if result.is_array() {
        plain(&text_of(result))
    } else if let Some(message) = result["message"].as_str().or(result["content"].as_str()) {
        message.into()
    } else {
        listed(result)
    };
    let (short, all) = in_short(&text);
    well(short, text_body(&all, false))
}

fn ran(result: &Value) -> Came {
    let said = [str_of(result, "stdout"), str_of(result, "stderr")].iter().map(|t| t.trim_matches('\n')).filter(|t| !t.trim().is_empty()).collect::<Vec<_>>().join("\n");
    let (mut short, all) = in_short(&plain(&said));
    if !result["backgroundTaskId"].is_null() {
        short = "Running in the background".into();
    }
    let mut body = if result["isImage"] == true { vec![] } else { text_body(&all, false) };
    for file in result["bashEditDiff"]["files"].as_array().into_iter().flatten() {
        let name = ["filePath", "path", "file"].iter().find_map(|k| file[*k].as_str()).map(str::to_string);
        let changes = diff(name, if file["structuredPatch"].is_array() { &file["structuredPatch"] } else { &file["hunks"] });
        if matches!(&changes, Body::Diff { parts, .. } if !parts.is_empty()) {
            body.push(changes);
        }
    }
    well(short, body)
}

fn read_file(result: &Value) -> Came {
    let file = &result["file"];
    let body = file["content"].as_str().map(|text| Body::Text { text: limit(text.into()), code: true, from: Some(file["startLine"].as_u64().unwrap_or(1)) });
    well(words::read(result), body.into_iter().collect())
}

fn found(result: &Value, text: &str) -> Came {
    let names = || result["filenames"].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join("\n");
    let all = result["content"].as_str().map_or_else(names, str::to_string);
    let all = if all.is_empty() && result["numFiles"].as_u64().unwrap_or_default() > 0 { text.to_string() } else { all };
    well(words::found(result), text_body(&all, false))
}

/// One short line stands on the step itself. Anything more is counted there, and shown when it is opened.
fn in_short(text: &str) -> (String, String) {
    let text = text.trim_matches('\n').trim_end();
    let lines = text.lines().count();
    if lines <= 1 && text.chars().count() <= 70 { (text.trim().into(), String::new()) } else { (counted(lines as u64, "line"), text.into()) }
}

fn text_body(text: &str, code: bool) -> Vec<Body> {
    if text.trim().is_empty() { vec![] } else { vec![Body::Text { text: limit(text.into()), code, from: None }] }
}

fn diff(file: Option<String>, parts: &Value) -> Body {
    let parts = parts.as_array().into_iter().flatten().map(|h| Hunk {
        old: h["oldStart"].as_u64().unwrap_or_default(),
        new: h["newStart"].as_u64().unwrap_or_default(),
        lines: h["lines"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect(),
    });
    Body::Diff { file, parts: parts.collect() }
}

/// An edit that has not been made yet. Where in the file it will be is not known.
fn planned(old: &str, new: &str) -> Body {
    let (old, new): (Vec<&str>, Vec<&str>) = (old.lines().collect(), new.lines().collect());
    let same = old.iter().zip(&new).take_while(|(a, b)| a == b).count();
    let end = old[same..].iter().rev().zip(new[same..].iter().rev()).take_while(|(a, b)| a == b).count();
    let mark = |sign: char, lines: &[&str]| lines.iter().map(|l| format!("{sign}{l}")).collect::<Vec<_>>();
    let lines = [
        mark(' ', &old[same.saturating_sub(3)..same]),
        mark('-', &old[same..old.len() - end]),
        mark('+', &new[same..new.len() - end]),
        mark(' ', &old[old.len() - end..(old.len() - end + 3).min(old.len())]),
    ];
    Body::Diff { file: None, parts: vec![Hunk { old: 0, new: 0, lines: lines.concat() }] }
}

fn todos(list: &Value) -> Vec<Todo> {
    list.as_array().into_iter().flatten().map(|t| Todo { state: str_of(t, "status").into(), text: str_of(t, "content").into() }).collect()
}

/// The thing that is under way.
fn doing(list: &[Todo]) -> String {
    list.iter().find(|t| t.state == "in_progress").map(|t| t.text.clone()).unwrap_or_default()
}

/* ---------- What Claude reports while it works ---------- */

/// One report, for the screen. Nothing when it is not about what can be seen.
pub fn heard(event: &Value) -> Option<Value> {
    let name = str_of(event, "hook_event_name");
    let helper = event["agent_id"].is_string();
    let (tool, input, id, cwd) = (str_of(event, "tool_name"), &event["tool_input"], str_of(event, "tool_use_id"), words::cwd_of(event));
    // What a helper does is its own business. But it may need your answer. And Claude's side chat (/btw) is a
    // helper of no kind: what it does and says goes to the panel beside the conversation.
    let side = helper && str_of(event, "agent_type").is_empty();
    let what = match name {
        // Claude makes a few more such helpers for itself, for example to name a side chat. They say nothing here.
        "SubagentStop" if side && !str_of(event, "last_assistant_message").is_empty() => {
            json!({ "what": "side", "agent": event["agent_id"], "text": event["last_assistant_message"] })
        }
        "PreToolUse" | "PostToolUse" | "PostToolUseFailure" if words::is_silent(tool) => return None,
        "PreToolUse" | "PostToolUse" | "PostToolUseFailure" if side || !helper => {
            let piece = match name {
                "PreToolUse" => step(id, tool, input, cwd),
                "PostToolUse" => {
                    // A picture only has a place once it is in the file.
                    let content = if event["tool_response"].is_array() { &event["tool_response"] } else { &Value::Null };
                    done(id, event, &event["tool_response"], content, false, vec![])
                }
                _ => done(id, event, &Value::Null, &event["error"], true, vec![]),
            };
            if side { json!({ "what": "side-step", "agent": event["agent_id"], "piece": piece }) } else { json!({ "what": "piece", "piece": piece }) }
        }
        _ if helper && name != "PermissionRequest" => return None,
        "MessageDisplay" => json!({ "what": "say", "id": event["message_id"], "at": event["index"], "text": event["delta"] }),
        "UserPromptSubmit" => {
            // Claude Code's own notices come this way too.
            if [GOES_ON, FROM_OTHERS, words::FROM_HELPER].iter().any(|own| str_of(event, "prompt").starts_with(own)) {
                return None;
            }
            let Some(Piece::You { said, .. }) = words(str_of(event, "prompt"), vec![]).into_iter().next() else { return None };
            json!({ "what": "you", "said": said })
        }
        "PermissionRequest" => json!({
            "what": "ask",
            "step": step("", tool, input, cwd),
            "questions": input["questions"],
            "helper": helper.then(|| str_of(event, "agent_type")),
        }),
        "Stop" | "StopFailure" | "Interrupt" | "PostModelSwitch" => json!({ "what": "stop" }),
        // After /clear it goes on in another file.
        "SessionEnd" if !matches!(str_of(event, "reason"), "clear" | "resume") => json!({ "what": "end" }),
        _ => return None,
    };
    let mut what = what;
    what["session"] = event["session_id"].clone();
    what["effort"] = event["effort"]["level"].clone();
    what["model"] = json!(event["to_model"].as_str().or(event["model"].as_str()).and_then(model_name));
    Some(what)
}

/// Yes, as Claude wants to hear it. `input` is what the tool is given now, such as your answers. A no is
/// said in Claude's own terminal: one that comes from here looks to Claude like the words of a tool.
pub fn yes(input: &Value) -> Value {
    let mut decision = json!({ "behavior": "allow" });
    if !input.is_null() {
        decision["updatedInput"] = input.clone();
    }
    json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": decision } })
}

/* ---------- Small things ---------- */

pub fn str_of<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

/// "claude-opus-5-5" is Opus 5.5. The date that some names end in says nothing.
pub fn model_name(id: &str) -> Option<String> {
    let id = id.split('[').next()?;
    let mut parts = id.strip_prefix("claude-")?.split('-').filter(|p| !(p.len() == 8 && p.bytes().all(|b| b.is_ascii_digit())));
    let first = parts.next()?;
    let name = first.chars().next()?.to_uppercase().chain(first.chars().skip(1)).collect::<String>();
    let number = parts.collect::<Vec<_>>().join(".");
    Some(format!("{name} {number}").trim_end().into())
}

/// All text in what was said, which may be one text or a list of blocks.
fn text_of(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => blocks.iter().filter_map(|b| b["text"].as_str().or(b.as_str())).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}

/// What is between `<tag>` and `</tag>`. The first may have more in it, such as an id.
pub fn inside<'a>(text: &'a str, tag: &str) -> Option<&'a str> {
    let start = text.find(&format!("<{tag}>"))? + tag.len() + 2;
    let end = text[start..].rfind(&format!("</{tag}>"))? + start;
    Some(text[start..end].trim())
}

fn without_tag(text: &str, tag: &str) -> String {
    let (open, close) = (format!("<{tag}>"), format!("</{tag}>"));
    let mut left = text.to_string();
    while let Some(start) = left.find(&open)
        && let Some(end) = left[start..].find(&close)
    {
        left.replace_range(start..start + end + close.len(), "");
    }
    left
}

/// Without the codes that colour text in a terminal.
pub fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut letters = text.chars().peekable();
    while let Some(c) = letters.next() {
        match (c, letters.peek()) {
            ('\x1b', Some('[')) => {
                letters.next();
                for c in letters.by_ref() {
                    if ('\x40'..='\x7e').contains(&c) {
                        break;
                    }
                }
            }
            ('\x1b', Some(']')) => {
                while let Some(c) = letters.next() {
                    if c == '\x07' || (c == '\x1b' && letters.next_if_eq(&'\\').is_some()) {
                        break;
                    }
                }
            }
            ('\x1b', _) | ('\r', Some('\n')) => {}
            _ => out.push(c),
        }
    }
    out
}

pub fn limit(text: String) -> String {
    let Some((end, _)) = text.char_indices().nth(MOST_LETTERS) else { return text };
    format!("{}\n… and {} more letters, which are not shown here", &text[..end], text[end..].chars().count())
}

pub fn counted(n: u64, word: &str) -> String {
    format!("{n} {word}{}", if n == 1 { "" } else { "s" })
}

fn heading(plan: &str) -> String {
    plan.lines().map(|l| l.trim_start_matches('#').trim()).find(|l| !l.is_empty()).unwrap_or_default().into()
}

/// The words that say best what an unknown tool is about.
fn first_words(input: &Value) -> String {
    const BEST: [&str; 10] = ["description", "title", "name", "query", "summary", "caption", "message", "subject", "path", "url"];
    let fits = |v: &Value| v.as_str().map(|t| t.lines().next().unwrap_or_default().trim().to_string()).filter(|t| !t.is_empty());
    BEST.iter().find_map(|k| fits(&input[*k])).or_else(|| input.as_object()?.values().find_map(fits)).map(|t| t.chars().take(200).collect()).unwrap_or_default()
}

/// Everything a tool was given, one thing on a line.
fn listed(input: &Value) -> String {
    let Some(all) = input.as_object() else {
        return if input.is_null() { String::new() } else { input.as_str().map_or_else(|| format!("{input:#}"), str::to_string) };
    };
    let one = |v: &Value| v.as_str().map_or_else(|| if v.is_object() || v.is_array() { format!("{v:#}") } else { v.to_string() }, str::to_string);
    all.iter().map(|(k, v)| format!("{k}: {}", one(v))).collect::<Vec<_>>().join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(line: Value) -> Vec<Piece> {
        pieces(&line, 7)
    }
    fn you(text: &str) -> Piece {
        Piece::You { said: vec![Said::Text { text: text.into() }], pictures: vec![] }
    }

    #[test]
    fn tells_your_words_from_what_claude_code_puts_there() {
        let user = |text: &str| of(json!({ "type": "user", "message": { "content": text } }));
        assert_eq!(user("hello\n<system-reminder>\nhidden\n</system-reminder>"), [you("hello")]);
        assert_eq!(user("<command-name>/add-dir</command-name>\n <command-message>add-dir</command-message>\n <command-args>C:\\x y</command-args>"), [Piece::Command { text: "/add-dir C:\\x y".into() }]);
        assert_eq!(user("<command-message>doctor</command-message>\n<command-name>/doctor</command-name>"), [Piece::Command { text: "/doctor".into() }]);
        assert_eq!(user("<local-command-stdout>Did not add \u{1b}[1mC:\\x\u{1b}[22m.</local-command-stdout>"), [Piece::CommandSaid { text: "Did not add C:\\x.".into(), bad: false }]);
        assert_eq!(user("<local-command-stdout>(no content)</local-command-stdout>"), []);
        assert_eq!(user("<bash-input> git status</bash-input>"), [Piece::Shell { text: "git status".into() }]);
        assert_eq!(user("<bash-stdout>one\ntwo</bash-stdout><bash-stderr></bash-stderr>"), [Piece::ShellSaid { text: "one\ntwo".into(), bad: false }]);
        assert_eq!(user("[Request interrupted by user]"), [Piece::Note { text: "Interrupted · What should Claude do instead?".into() }]);
        assert_eq!(user("[Request interrupted by user for tool use]"), []);
        assert_eq!(of(json!({ "type": "user", "isMeta": true, "message": { "content": "hidden" } })), []);
        assert_eq!(of(json!({ "type": "user", "isSidechain": true, "message": { "content": "a helper" } })), []);
        let done = user("<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n<summary>Background command \"build\" completed</summary>\n</task-notification>");
        assert!(matches!(&done[..], [Piece::Step { act: "told", tool, target, .. }, Piece::Done { bad: false, .. }] if tool == "run" && target == "Background command \"build\" completed"));
        let peer = of(json!({ "type": "user", "isMeta": true, "origin": { "kind": "peer", "name": "links", "from": "a1", "senderTaskId": "a1", "body": "Half way." }, "message": { "content": "hidden" } }));
        assert!(matches!(&peer[..], [Piece::Step { act: "message", target, .. }, Piece::Done { body, .. }] if target == "Message from @links" && body == &[Body::Words { text: "Half way.".into() }]));
        let given = of(json!({ "type": "attachment", "attachment": { "type": "nested_memory", "displayPath": "app/CLAUDE.md", "content": { "content": "# App" } } }));
        assert!(matches!(&given[..], [Piece::Step { target, .. }, _] if target == "Loaded app/CLAUDE.md"));
    }

    #[test]
    fn a_report_of_a_helper_is_not_yours() {
        let report = "Two are broken.";
        let origin = |kind: &str| json!({ "kind": "peer", "from": "a1", "senderTaskId": "a1", "name": kind, "body": "[Subagent hand-back] The report follows:\n  Two are broken.", "handbackReportText": report, "webFetchReport": kind == "web-fetch" });
        let working = |origin: Value| of(json!({ "type": "attachment", "attachment": { "type": "queued_command", "prompt": "<agent-message from=\"a1\">\nraw\n</agent-message>", "isMeta": true, "origin": origin } }));
        let resting = |origin: Value| of(json!({ "type": "user", "isMeta": true, "origin": origin, "message": { "content": "Another Claude session sent a message:\nraw" } }));
        let kept = Piece::Report { agent: "a1".into(), text: report.into() };
        for all in [working(origin("Explore")), resting(origin("Explore"))] {
            assert!(matches!(&all[..], [first, Piece::Step { act: "message", target, .. }, Piece::Done { body, .. }] if *first == kept && target == "Message from @Explore" && body == &[Body::Words { text: report.into() }]), "{all:?}");
        }
        assert_eq!([working(origin("web-fetch")), resting(origin("web-fetch"))], [[kept.clone()], [kept]]);
        let half = working(json!({ "kind": "peer", "from": "a1", "senderTaskId": "a1", "name": "Explore", "body": "Half way." }));
        assert!(matches!(&half[..], [Piece::Step { act: "message", .. }, Piece::Done { body, .. }] if body == &[Body::Words { text: "Half way.".into() }]));
        // Your own words, sent while Claude works, stay yours.
        assert_eq!(working(json!({ "kind": "human" })), [you("<agent-message from=\"a1\">\nraw\n</agent-message>")]);
        assert_eq!(heard(&json!({ "hook_event_name": "UserPromptSubmit", "prompt": "<agent-message from=\"a1\">\nraw\n</agent-message>" })), None);

        let agent = |result: Value| match done("t", &Value::Null, &result, &json!("x"), false, vec![]) { Piece::Done { agent, body, .. } => (agent, body.len()), _ => panic!() };
        assert_eq!(agent(json!({ "isAsync": true, "agentId": "a1" })), ("a1".into(), 0));
        assert_eq!(agent(json!({ "success": true, "message": "Resuming agent a1", "resumedAgentId": "a1" })), ("a1".into(), 0));
        assert_eq!(agent(json!({ "agentId": "a1", "totalToolUseCount": 1, "handbackReport": { "text": report } })), ("a1".into(), 1));
    }

    #[test]
    fn tells_how_a_workflow_goes() {
        let script = "export const meta = { name: 'count-fruit', description: 'Counts', phases: [{ title: 'Look' }] }";
        let Piece::Step { act: "flow", target, about, given, .. } = step("t", "Workflow", &json!({ "script": script }), "") else { panic!() };
        assert_eq!((target.as_str(), about.as_str(), given.len()), ("count-fruit", "Counts", 2));
        let began = json!({ "status": "async_launched", "taskId": "w1", "runId": "wf_ab-1", "workflowName": "count-fruit", "summary": "Counts", "transcriptDir": "C:\\p\\x-y\\s1\\subagents\\workflows\\wf_ab-1" });
        let Piece::Done { body, .. } = done("t", &Value::Null, &began, &Value::Null, false, vec![]) else { panic!() };
        assert!(matches!(&body[..], [Body::Flow { run, task, home, .. }] if run == "wf_ab-1" && task == "w1" && home == "s1"));

        let ended = |text: &str| match &finished_behind(text)[..] {
            [Piece::Step { act: "flowend", tool, target, given, .. }, Piece::Done { bad, body, .. }] => {
                let [Body::Flow { run, task, .. }] = &given[..] else { panic!() };
                (tool.clone(), target.clone(), run.clone(), task.clone(), *bad, body.clone())
            }
            other => panic!("{other:?}"),
        };
        let well = ended("<task-notification>\n<task-id>w1</task-id>\n<status>completed</status>\n<summary>Dynamic workflow \"Counts\" completed</summary>\n<result>\"Two, not wf_other\"</result>\n<usage><duration_ms>8400</duration_ms></usage>\n<diagnostics>C:\\x\\wf_ab-1\\journal.jsonl</diagnostics>\n</task-notification>");
        assert_eq!(well, ("done".into(), "Dynamic workflow \"Counts\" completed · 8s".into(), "wf_ab-1".into(), "w1".into(), false, vec![Body::Words { text: "Two, not wf_other".into() }]));
        let failed = ended("<task-notification>\n<task-id>w1</task-id>\n<status>failed</status>\n<summary>Dynamic workflow \"Counts\" failed: Error: Empty\n at &lt;anonymous&gt;</summary>\n</task-notification>");
        assert_eq!((failed.0.as_str(), failed.4, &failed.5), ("failed", true, &text_body("Error: Empty\n at <anonymous>", false)));
        let paused = ended("<task-notification>\n<task-id>w1</task-id>\n<summary>Task \"Counts\" was paused by the user</summary>\n<recovery>Workflow({resumeFromRunId: 'wf_ab-1'})</recovery>\n</task-notification>");
        assert_eq!((paused.0.as_str(), paused.2.as_str()), ("paused", "wf_ab-1"));
        assert_eq!(heard(&json!({ "hook_event_name": "UserPromptSubmit", "prompt": format!("{GOES_ON}{{}})") })), None);
    }

    #[test]
    fn keeps_pasted_text_apart() {
        let text = "look at this:\n<pasted_content id=\"1\">\none\ntwo\n</pasted_content>\nand fix it";
        assert_eq!(said(text), [Said::Text { text: "look at this:".into() }, Said::Pasted { text: "one\ntwo".into() }, Said::Text { text: "and fix it".into() }]);
        assert_eq!(said("a <pasted_content of its own"), [Said::Text { text: "a <pasted_content of its own".into() }]);
    }

    #[test]
    fn says_what_came_of_a_step() {
        let here = json!({ "cwd": if cfg!(windows) { "C:\\p" } else { "/p" } });
        let well = |result: Value, content: &str| match done("t", &here, &result, &json!(content), false, vec![]) {
            Piece::Done { bad: false, refused: "", short, body, .. } => (short, body),
            other => panic!("{other:?}"),
        };
        assert_eq!(well(json!({ "stdout": "\u{1b}[32mok\u{1b}[0m\n", "stderr": "" }), "ok"), ("ok".into(), vec![]));
        assert_eq!(well(json!({ "stdout": "one\r\ntwo\n", "stderr": "" }), ""), ("2 lines".into(), text_body("one\ntwo", false)));
        assert_eq!(well(json!({ "stdout": "", "stderr": "", "backgroundTaskId": "b" }), "").0, "Running in the background");
        assert_eq!(well(json!({ "type": "text", "file": { "content": "a\nb", "numLines": 2, "startLine": 5, "totalLines": 40 } }), "").0, "2 lines");
        assert_eq!(well(json!({ "filenames": ["a.rs", "b.rs"], "numFiles": 2, "mode": "files_with_matches" }), "").0, "2 files");
        assert_eq!(well(json!({ "filenames": [], "numFiles": 0, "content": "a:1\na:2", "numLines": 2 }), "").0, "2 lines");
        assert_eq!(well(json!({ "totalToolUseCount": 1, "totalDurationMs": 61_000, "content": [{ "type": "text", "text": "Three places." }] }), ""), ("Done (1 tool use · 1m 1s)".into(), vec![Body::Words { text: "Three places.".into() }]));
        assert_eq!(well(json!({ "isAsync": true, "status": "async_launched" }), "x").0, "Backgrounded agent");
        assert_eq!(well(json!({ "success": true, "commandName": "x" }), "x").0, "Loaded skill");
        assert_eq!(well(json!({ "success": true, "message": "Resuming agent a0" }), "{}").0, "Resuming agent a0");
        assert_eq!(well(json!({ "success": true, "unheard": 1 }), "It worked.").0, "It worked.");
        let patch = json!({ "structuredPatch": [{ "oldStart": 4, "newStart": 4, "lines": [" a", "-b", "+c"] }] });
        assert_eq!(well(patch, ""), ("Added 1 line, removed 1 line".into(), vec![Body::Diff { file: None, parts: vec![Hunk { old: 4, new: 4, lines: vec![" a".into(), "-b".into(), "+c".into()] }] }]));
        let new = str_of(&here, "cwd").to_string() + "/new.md";
        assert_eq!(well(json!({ "filePath": new, "content": "a\nb\n", "structuredPatch": [] }), "").0, "Wrote 2 lines to new.md");
        let Piece::Done { why, .. } = done("t", &here, &json!({ "plan": "# A", "filePath": new }), &Value::Null, false, vec![]) else { panic!() };
        assert_eq!(why, "Plan saved to: new.md");

        let wrong = |line: Value, content: &str| match done("t", &line, &Value::Null, &json!(content), true, vec![]) {
            Piece::Done { bad, refused, short, why, body, .. } => (bad, refused, short, why, body.len()),
            other => panic!("{other:?}"),
        };
        let failed = |short: &str, more: usize| (true, "", short.to_string(), String::new(), more);
        assert_eq!(wrong(json!({}), "Exit code 1\nit broke"), failed("Error: Exit code 1", 1));
        assert_eq!(wrong(json!({}), "<tool_use_error>File has not been read yet.</tool_use_error>"), failed("Error: File has not been read yet.", 0));
        assert_eq!(wrong(json!({ "toolDenialKind": "user-rejected", "permissionDecision": { "source": "config" } }), "This command requires approval"), failed("Error: This command requires approval", 0));
        assert_eq!(wrong(json!({ "toolDenialKind": "user-rejected" }), "The user doesn't want to proceed with this tool use. The tool use was rejected."), (false, "you", words::INTERRUPTED.into(), String::new(), 0));
        assert_eq!(wrong(json!({ "toolDenialKind": "permission-rule" }), "Not here."), (false, "rule", "Not run · permission denied".into(), "Reason: Not here.".into(), 1));
    }

    #[test]
    fn says_what_it_sets_out_to_do() {
        let of = |tool: &str, input: Value| match step("t", tool, &input, "/p") {
            Piece::Step { act, target, about, no, wrong, .. } => (act, target, about, no, wrong),
            other => panic!("{other:?}"),
        };
        let read = |more: Value| { let mut i = json!({ "file_path": "/p/a.md" }); i.as_object_mut().unwrap().extend(more.as_object().unwrap().clone()); of("Read", i).2 };
        assert_eq!([read(json!({})), read(json!({ "offset": 5, "limit": 4 })), read(json!({ "offset": 5 })), read(json!({ "pages": "1-5" }))], ["", "lines 5-8", "from line 5", "pages 1-5"]);
        assert_eq!(of("Agent", json!({ "description": "Look", "subagent_type": "general-purpose" })).2, "Agent");
        assert_eq!(of("Agent", json!({ "description": "Look", "subagent_type": "Explore" })).2, "Explore");
        let edit = of("Edit", json!({ "file_path": "/p/a.md" }));
        assert_eq!((edit.3.as_str(), edit.4.as_str()), ("Rejected update to a.md", "Couldn't edit file"));
        let note = of("NotebookEdit", json!({ "notebook_path": "/p/n.ipynb", "cell_id": "c1" }));
        assert_eq!((note.1.as_str(), note.3.as_str()), ("/p/n.ipynb@c1", "Rejected replace cell in n.ipynb at cell c1"));
        let ask = of("AskUserQuestion", json!({ "questions": [{ "question": "Which color?", "options": [{ "label": "Yellow" }, { "label": "Black" }] }] }));
        assert_eq!((ask.1.as_str(), ask.2.as_str()), ("Which color?", "(Yellow / Black)"));
        let quiet = json!({ "type": "assistant", "message": { "content": [{ "type": "tool_use", "id": "t", "name": "ToolSearch", "input": {} }] } });
        assert_eq!(super::pieces(&quiet, 0), []);
    }

    #[test]
    fn knows_when_a_thought_began() {
        let path = std::env::temp_dir().join(format!("armstrong-thought-{}.jsonl", std::process::id()));
        let first = json!({ "type": "user", "uuid": "a", "timestamp": "T1", "message": { "content": "one" } }).to_string() + "\n";
        let thought = json!({ "type": "assistant", "uuid": "b", "timestamp": "T2", "message": { "content": [{ "type": "thinking", "thinking": "Hm." }] } }).to_string() + "\n";
        std::fs::write(&path, format!("{first}{thought}{thought}")).unwrap();
        let all = |from: usize| between(&path, from as u64, path.metadata().unwrap().len(), true).pieces.into_iter().filter_map(|p| if let Piece::Think { since, .. } = p { Some(since) } else { None }).collect::<Vec<_>>();
        assert_eq!(all(0), ["T1", "T2"]);
        assert_eq!(all(first.len()), ["T1", "T2"]);
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn a_tool_it_does_not_know_still_gets_a_line() {
        let Piece::Step { act, tool, target, about, given, .. } = step("t", "mcp__github__create_issue", &json!({ "labels": ["mac"], "title": "Build it" }), "") else { panic!() };
        assert_eq!((act, tool.as_str(), target.as_str(), about.as_str()), ("mcp", "create_issue", "Build it", "github"));
        assert!(matches!(&given[..], [Body::Text { text, .. }] if text.contains("title: Build it") && text.contains("\"mac\"")));
        let Piece::Step { act, tool, .. } = step("t", "BrandNew", &json!({ "deep": { "x": 1 } }), "") else { panic!() };
        assert_eq!((act, tool.as_str()), ("other", "BrandNew"));
    }

    #[test]
    fn an_edit_shows_only_what_changes() {
        let Body::Diff { parts, .. } = planned("a\nb\nc\nd\ne\nf", "a\nb\nc\nd\nE\nf") else { panic!() };
        assert_eq!(parts[0].lines, [" b", " c", " d", "-e", "+E", " f"]);
        let Body::Diff { parts, .. } = planned("", "new") else { panic!() };
        assert_eq!(parts[0].lines, ["+new"]);
        let Body::Diff { parts, .. } = planned("a\na", "a\na\na") else { panic!() };
        assert_eq!(parts[0].lines, [" a", " a", "+a"]);
    }

    #[test]
    fn reads_the_end_first_and_then_only_what_is_new() {
        let path = std::env::temp_dir().join(format!("armstrong-talk-{}.jsonl", std::process::id()));
        let line = |n: u32| json!({ "parentUuid": null, "type": "user", "message": { "content": format!("message {n} {}", "x".repeat(20_000)) } }).to_string() + "\n";
        let blob = format!("{{\"type\":\"api-request-blob\",\"broken\":{}\n", "y".repeat(300_000));
        let mut all: String = (0..200).map(line).collect();
        all.push_str(&blob);
        all.push_str(&line(200));
        let half = line(201);
        std::fs::write(&path, format!("{all}{}", &half[..50])).unwrap();

        let number = |p: &Piece| match p {
            Piece::You { said, .. } => match &said[0] { Said::Text { text } => text.split(' ').nth(1).unwrap().parse::<u32>().unwrap(), _ => panic!() },
            _ => panic!(),
        };
        let len = path.metadata().unwrap().len();
        let end = last(&path, len);
        assert!(end.pieces.len() >= ENOUGH && end.from > 0);
        assert_eq!((number(end.pieces.last().unwrap()), end.to), (200, all.len() as u64));
        // The part before it ends where this one begins.
        let before = last(&path, end.from);
        assert_eq!((number(&before.pieces[0]), before.from), (0, 0));
        assert_eq!(number(before.pieces.last().unwrap()) + 1, number(&end.pieces[0]));

        std::fs::write(&path, format!("{all}{half}")).unwrap();
        let len = path.metadata().unwrap().len();
        let new = between(&path, end.to, len, true);
        assert_eq!((new.pieces.len(), number(&new.pieces[0]), new.to), (1, 201, len));
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn leaves_out_what_was_taken_back() {
        let path = std::env::temp_dir().join(format!("armstrong-back-{}.jsonl", std::process::id()));
        let line = |id: &str, parent: &str, text: &str| json!({ "type": if text.starts_with("answer") { "assistant" } else { "user" }, "uuid": id, "parentUuid": parent, "isMeta": text == "note", "message": { "content": [{ "type": "text", "text": text }] } }).to_string() + "\n";
        let lines = [line("a", "", "one"), line("b", "a", "answer 1"), line("c", "b", "two"), line("d", "c", "answer 2"), line("e", "b", "two again"), line("f", "e", "answer 3"), line("g", "b", "note"), line("h", "g", "three"), line("i", "h", "answer 4")];
        let at = |n: usize| lines[..n].iter().map(String::len).sum::<usize>() as u64;
        std::fs::write(&path, lines.concat()).unwrap();
        let back = |part: &Part| part.pieces.iter().zip(&part.places).filter_map(|(p, (at, _))| if let Piece::Back { to } = p { Some((*to, *at)) } else { None }).collect::<Vec<_>>();
        let len = path.metadata().unwrap().len();
        assert_eq!(back(&between(&path, 0, len, true)), [(at(2), at(4)), (at(2), at(6))]);
        // The line that it goes on from was read before.
        assert_eq!(back(&between(&path, at(4), at(5), true)), [(at(2), at(4))]);
        assert_eq!(back(&between(&path, at(5), len, true)), [(at(2), at(6))]);
        assert_eq!(back(&between(&path, at(7), len, true)), []);
        // Steps at the same time also go on from an earlier line, but nothing was taken back.
        let steps = [line("a", "", "one"), line("b", "a", "answer 1"), line("c", "b", "answer 2"), line("d", "b", "two")];
        std::fs::write(&path, steps.concat()).unwrap();
        assert_eq!(back(&between(&path, 0, path.metadata().unwrap().len(), true)), []);
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn messages_that_wait_and_pull_requests() {
        let waits = |text: &str, agent: &str, said: &str| assert_eq!(of(json!({ "type": "queue-operation", "operation": "enqueue", "content": text })), [Piece::Wait { text: text.into(), agent: agent.into(), said: said.into() }]);
        waits("next", "", "");
        waits("<task-notification>x", "", "");
        waits("<agent-message from=\"a1\">\nHalf way.\n</agent-message>", "a1", "Half way.");
        assert_eq!(of(json!({ "type": "queue-operation", "operation": "dequeue" })), [Piece::Next { text: None }]);
        assert_eq!(of(json!({ "type": "attachment", "attachment": { "type": "queued_command", "prompt": "next" } })), [you("next")]);
        assert_eq!(of(json!({ "type": "pr-link", "prNumber": 12, "prUrl": "https://github.com/a/b/pull/12" })), [Piece::Link { name: "PR #12".into(), url: "https://github.com/a/b/pull/12".into() }]);
        assert_eq!(of(json!({ "type": "pr-link", "prNumber": 12, "prUrl": "javascript:x" })), []);
    }

    #[test]
    fn names_models() {
        assert_eq!(model_name("claude-opus-5-5").unwrap(), "Opus 5.5");
        assert_eq!(model_name("claude-haiku-4-5-20251001").unwrap(), "Haiku 4.5");
        assert_eq!(model_name("claude-fable-5-2[1m]").unwrap(), "Fable 5.2");
        assert_eq!(model_name("<synthetic>"), None);
    }

    #[test]
    fn the_side_chat_has_its_own_news() {
        let side = |more: Value| {
            let mut event = json!({ "session_id": "s", "agent_id": "a1" });
            event.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            heard(&event)
        };
        let read = side(json!({ "hook_event_name": "PreToolUse", "tool_name": "Read", "tool_use_id": "t1", "tool_input": { "file_path": "C:/p/notes.txt" } })).unwrap();
        assert_eq!((read["what"].as_str(), read["agent"].as_str(), read["piece"]["act"].as_str()), (Some("side-step"), Some("a1"), Some("read")));
        let said = side(json!({ "hook_event_name": "SubagentStop", "agent_type": "", "last_assistant_message": "Line 2 is **pears**." })).unwrap();
        assert_eq!((said["what"].as_str(), said["text"].as_str(), said["session"].as_str()), (Some("side"), Some("Line 2 is **pears**."), Some("s")));
        // Claude naming the side chat for itself, and a helper of a kind that the conversation started.
        assert_eq!(side(json!({ "hook_event_name": "SubagentStop", "agent_type": "" })), None);
        assert_eq!(side(json!({ "hook_event_name": "SubagentStop", "agent_type": "Explore", "last_assistant_message": "Found it." })), None);
        assert_eq!(side(json!({ "hook_event_name": "PreToolUse", "agent_type": "Explore", "tool_name": "Read", "tool_input": {} })), None);
        let ran = side(json!({ "hook_event_name": "PostToolUse", "tool_name": "Read", "tool_use_id": "t1", "tool_input": {}, "tool_response": {} })).unwrap();
        assert_eq!((ran["what"].as_str(), ran["piece"]["kind"].as_str(), ran["piece"]["id"].as_str()), (Some("side-step"), Some("done"), Some("t1")));
        assert_eq!(heard(&json!({ "hook_event_name": "PostToolUse", "agent_id": "a2", "agent_type": "Explore", "tool_name": "Read", "tool_input": {} })), None);
        let own = heard(&json!({ "hook_event_name": "PostToolUse", "tool_name": "Read", "tool_use_id": "t2", "tool_input": {}, "tool_response": {} })).unwrap();
        assert_eq!((own["what"].as_str(), own["piece"]["id"].as_str()), (Some("piece"), Some("t2")));
    }

    #[test]
    fn answers_a_question() {
        let said = |input: Value| yes(&input)["hookSpecificOutput"]["decision"].clone();
        assert_eq!(said(Value::Null), json!({ "behavior": "allow" }));
        assert_eq!(said(json!({ "a": 1 })), json!({ "behavior": "allow", "updatedInput": { "a": 1 } }));
    }

    /// `ARMSTRONG_TALK=<session id> cargo test -- --ignored counts` reads a real conversation and prints only counts.
    #[test]
    #[ignore]
    fn counts_a_real_conversation() {
        let id = std::env::var("ARMSTRONG_TALK").unwrap();
        let mut counts = std::collections::BTreeMap::<String, usize>::new();
        let (mut before, mut parts, mut yours, mut gone) = (None, 0, vec![], vec![]);
        loop {
            let part = read(&id, None, before).unwrap();
            for (piece, (place, _)) in part.pieces.iter().zip(&part.places) {
                match piece {
                    Piece::Back { to } => gone.push((*to, *place)),
                    piece if piece.is_yours() => yours.push(*place),
                    _ => {}
                }
                let value = serde_json::to_value(piece).unwrap();
                *counts.entry(format!("{} {}", str_of(&value, "kind"), str_of(&value, "act"))).or_default() += 1;
            }
            parts += 1;
            if part.from == 0 {
                break;
            }
            before = Some(part.from);
        }
        let left = yours.iter().filter(|at| !gone.iter().any(|(from, to)| (from..to).contains(at))).count();
        println!("COUNTS {parts} parts, {left} of your {} messages still count, {counts:?}", yours.len());
    }
}
