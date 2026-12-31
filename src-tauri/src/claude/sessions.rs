//! Past conversations: the same list as `/resume`.

use super::config_dir;
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, UNIX_EPOCH};

/// Titles sit near the start or the end of a conversation file, and files can be very large.
const PART: u64 = 64 * 1024;

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub title: String,
    /// Milliseconds since 1970.
    pub updated: u64,
    /// The session it went on in.
    #[serde(skip)]
    next: Option<String>,
}

fn is_id(name: &str) -> bool {
    uuid::Uuid::try_parse(name).is_ok() && name.len() == 36
}

/// The folder Claude uses for conversations started in `cwd`. Claude follows links to the real folder.
fn folder_for(cwd: &str) -> Option<PathBuf> {
    folder_named(cwd).or_else(|| folder_named(&real(cwd)?))
}

/// Where a link, or a short Windows name such as `RUNNER~1`, really leads.
pub fn real(cwd: &str) -> Option<String> {
    let path = fs::canonicalize(cwd).ok()?.into_os_string().into_string().ok()?;
    Some(match path.strip_prefix(r"\\?\") {
        Some(rest) => rest.strip_prefix(r"UNC\").map_or_else(|| rest.into(), |share| format!(r"\\{share}")),
        None => path,
    })
}

fn folder_named(cwd: &str) -> Option<PathBuf> {
    let plain: String =
        cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    // Claude counts in UTF-16 units, so a character outside the basic set becomes two dashes.
    let plain = if cwd.chars().any(|c| c.len_utf16() > 1) {
        cwd.encode_utf16()
            .map(|u| char::from_u32(u.into()).filter(char::is_ascii_alphanumeric).unwrap_or('-'))
            .collect()
    } else {
        plain
    };
    let root = config_dir().join("projects");
    let long = plain.len() > 200;
    let wanted = plain.get(..200).unwrap_or(&plain);
    fs::read_dir(root).ok()?.flatten().find_map(|e| {
        let name = e.file_name().into_string().ok()?;
        let same = if long {
            name.get(..200).is_some_and(|n| n.eq_ignore_ascii_case(wanted))
        } else {
            name.eq_ignore_ascii_case(wanted)
        };
        same.then(|| e.path())
    })
}

/// The conversation file of a session, wherever it was started.
pub fn file_of(id: &str) -> Option<PathBuf> {
    if !is_id(id) {
        return None;
    }
    let name = format!("{id}.jsonl");
    fs::read_dir(config_dir().join("projects"))
        .ok()?
        .flatten()
        .map(|e| e.path().join(&name))
        .find(|p| p.is_file())
}

/// How far one conversation file was counted, for one width of the screen.
struct Counted {
    file: PathBuf,
    cols: usize,
    /// Bytes read so far, always up to the end of a whole line.
    done: u64,
    lines: usize,
    /// The line at which each message began, since the last summary.
    starts: HashMap<u128, usize>,
}

/// The counts asked for last. A long conversation is read once, and after that only what was added.
static COUNTED: LazyLock<Mutex<Vec<Counted>>> = LazyLock::new(Default::default);
const KEEP: usize = 8;

/// About how many lines this conversation takes on a screen of `cols` wide. Claude does not say, and
/// folds some results and not others, so this is only a guess to begin with.
pub fn lines_on_screen(id: &str, cols: usize) -> usize {
    let Some(file) = file_of(id) else { return 0 };
    // One at a time: a second ask for the same file waits, and then finds it counted.
    let mut all = COUNTED.lock().unwrap();
    let mut counted = match all.iter().position(|c| c.file == file && c.cols == cols) {
        Some(at) => all.remove(at),
        None => Counted::new(file, cols),
    };
    counted.read_on();
    let lines = counted.lines;
    all.push(counted);
    if all.len() > KEEP {
        all.remove(0);
    }
    lines
}

impl Counted {
    fn new(file: PathBuf, cols: usize) -> Self {
        Self { file, cols, done: 0, lines: 0, starts: HashMap::new() }
    }

    /// Claude only adds to the end of the file. If it is shorter than what was read, it was made anew.
    fn read_on(&mut self) {
        let Ok(mut file) = File::open(&self.file) else { return };
        if file.metadata().map_or(0, |m| m.len()) < self.done {
            *self = Self::new(std::mem::take(&mut self.file), self.cols);
        }
        if file.seek(SeekFrom::Start(self.done)).is_err() {
            return;
        }
        // A line at a time, so a long conversation never has to fit in memory.
        let mut reader = BufReader::new(file);
        let mut line = Vec::new();
        loop {
            line.clear();
            match reader.read_until(b'\n', &mut line) {
                // The last line is still being written when it has no end yet.
                Ok(n) if n > 0 && line.ends_with(b"\n") => {
                    self.done += n as u64;
                    self.add(&line);
                }
                _ => return,
            }
        }
    }

    fn add(&mut self, line: &[u8]) {
        let Ok(line) = serde_json::from_str::<Value>(&String::from_utf8_lossy(line)) else { return };
        if line["subtype"] == "compact_boundary" {
            // Claude made it shorter. It shows the last part it kept, and what came after.
            let kept = line["compactMetadata"]["preservedSegment"]["headUuid"].as_str();
            self.lines = kept.and_then(uuid_number).and_then(|id| self.starts.get(&id)).map_or(0, |at| self.lines - at);
            self.starts.clear();
        }
        if let Some(id) = line["uuid"].as_str().and_then(uuid_number) {
            self.starts.insert(id, self.lines);
        }
        self.lines += height(&line, self.cols);
    }
}

fn uuid_number(id: &str) -> Option<u128> {
    uuid::Uuid::try_parse(id).ok().map(|u| u.as_u128())
}

fn height(line: &Value, cols: usize) -> usize {
    let mine = line["type"] == "user";
    if !(mine || line["type"] == "assistant")
        || ["isMeta", "isSidechain", "isCompactSummary"].iter().any(|k| line[k] == true)
    {
        return 0;
    }
    let width = cols.saturating_sub(4).max(10);
    let of = |text: &str| text.trim().lines().map(|l| l.chars().count().div_ceil(width).max(1)).sum::<usize>();
    match &line["message"]["content"] {
        Value::String(text) => 1 + of(text),
        Value::Array(parts) => parts
            .iter()
            .map(|p| match p["type"].as_str() {
                Some("text") => 1 + p["text"].as_str().map_or(0, of),
                // An edit is shown with the lines around it.
                Some("tool_use") => match (p["input"]["old_string"].as_str(), p["input"]["new_string"].as_str()) {
                    (Some(old), Some(new)) => 8 + of(old) + of(new),
                    _ => 2,
                },
                Some("tool_result") => 2,
                _ => 0,
            })
            .sum(),
        _ => 0,
    }
}

type Known = HashMap<PathBuf, (u64, u64, Option<Session>)>;
static KNOWN: LazyLock<Mutex<Known>> = LazyLock::new(Default::default);

/// Newest first.
pub fn list(cwd: &str) -> Vec<Session> {
    let Some(folder) = folder_for(cwd) else { return vec![] };
    let mut known = KNOWN.lock().unwrap();
    let mut found: Vec<Session> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let path = e.path();
            let id = path.file_stem()?.to_str().filter(|n| is_id(n))?.to_string();
            if path.extension()? != "jsonl" {
                return None;
            }
            // Asking the file itself: Windows updates the folder's copy of these late.
            let meta = fs::metadata(&path).ok()?;
            let updated = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64;
            match known.get(&path) {
                Some((t, n, s)) if (*t, *n) == (updated, meta.len()) => s.clone(),
                _ => {
                    let s = read(&path, id, updated);
                    known.insert(path, (updated, meta.len(), s.clone()));
                    s
                }
            }
        })
        .collect();
    // Continued under another id: only the later one is in /resume.
    let there: HashSet<String> = found.iter().map(|s| s.id.clone()).collect();
    found.retain(|s| s.next.as_ref().is_none_or(|next| !there.contains(next)));
    found.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| a.id.cmp(&b.id)));
    found
}

fn read(path: &Path, id: String, updated: u64) -> Option<Session> {
    let mut file = File::open(path).ok()?;
    let mut head = Vec::new();
    (&file).take(PART).read_to_end(&mut head).ok()?;
    let len = file.metadata().ok()?.len();
    let mut tail = Vec::new();
    if len > PART {
        file.seek(SeekFrom::Start(len - PART)).ok()?;
        file.read_to_end(&mut tail).ok()?;
    }
    let head = lines(&head);
    let tail = if len > PART { lines(&tail) } else { head.clone() };
    // Helpers that Claude started, and sessions run by other programs, are not in /resume.
    if head.first().is_some_and(|l| l["isSidechain"] == true) {
        return None;
    }
    let by_program = |l: &Value| {
        matches!(l["entrypoint"].as_str(), Some("sdk-cli" | "sdk-ts" | "sdk-py"))
            || matches!(l["sessionKind"].as_str(), Some("daemon" | "daemon-worker"))
    };
    if head.iter().find(|l| l["entrypoint"].is_string()).is_some_and(by_program) {
        return None;
    }
    // It went to the background, and nothing was said there yet: Claude cannot bring this one back, only the one before it.
    if len <= PART && head.iter().any(|l| l["type"] == "agent-name") && !any_words(&head) {
        return None;
    }
    let title = title(&head, &tail)?;
    Some(Session { id, title, updated, next: continued_in(&tail).map(Into::into) })
}

fn any_words(lines: &[Value]) -> bool {
    lines.iter().any(|l| matches!(l["type"].as_str(), Some("user" | "assistant")))
}

/// Something was said in this session, so Claude can bring it back.
pub fn began(id: &str) -> bool {
    let Some(file) = file_of(id).and_then(|p| File::open(p).ok()) else { return false };
    let mut head = Vec::new();
    file.take(PART).read_to_end(&mut head).is_ok() && (head.len() as u64 == PART || any_words(&lines(&head)))
}

/// The session that this one went on in when it was moved to the background, and whether that was within the last minute.
pub fn went_on(id: &str) -> Option<(String, bool)> {
    let mut file = File::open(file_of(id)?).ok()?;
    let about = file.metadata().ok()?;
    let mut tail = Vec::new();
    file.seek(SeekFrom::Start(about.len().saturating_sub(PART))).ok()?;
    file.read_to_end(&mut tail).ok()?;
    let just_now = about.modified().ok()?.elapsed().is_ok_and(|t| t < Duration::from_secs(60));
    Some((continued_in(&lines(&tail))?.into(), just_now))
}

/// Whole lines only: a part may start or end in the middle of one.
fn lines(part: &[u8]) -> Vec<Value> {
    String::from_utf8_lossy(part).lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
}

fn continued_in(tail: &[Value]) -> Option<&str> {
    let last = tail.iter().rev().find(|l| {
        matches!(l["type"].as_str(), Some("continued-in" | "user" | "assistant"))
    })?;
    last["continuedInSessionId"].as_str().filter(|id| is_id(id))
}

fn title(head: &[Value], tail: &[Value]) -> Option<String> {
    let last = |part: &[Value], kind: &str, key: &str| {
        part.iter()
            .rev()
            .filter(|l| l["type"] == kind)
            .find_map(|l| l[key].as_str())
            .filter(|t| !t.trim().is_empty())
            .map(tidy)
    };
    last(tail, "custom-title", "customTitle")
        .or_else(|| last(head, "custom-title", "customTitle"))
        .or_else(|| last(tail, "ai-title", "aiTitle"))
        .or_else(|| last(head, "ai-title", "aiTitle"))
        .or_else(|| last(tail, "last-prompt", "lastPrompt"))
        .or_else(|| last(tail, "summary", "summary"))
        .or_else(|| first_prompt(head))
}

fn tidy(text: &str) -> String {
    let one_line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if one_line.chars().count() > 120 {
        one_line.chars().take(119).chain(['…']).collect()
    } else {
        one_line
    }
}

fn first_prompt(head: &[Value]) -> Option<String> {
    let mut command = None;
    for line in head {
        if line["type"] != "user" || line["isMeta"] == true || line["isCompactSummary"] == true {
            continue;
        }
        let content = &line["message"]["content"];
        let texts: Vec<&str> = match content {
            Value::String(s) => vec![s],
            Value::Array(parts) => parts.iter().filter_map(|p| p["text"].as_str()).collect(),
            _ => vec![],
        };
        for text in texts {
            if let Some(name) = between(text, "<command-name>", "</command-name>") {
                command.get_or_insert_with(|| tidy(name));
            } else if let Some(cmd) = between(text, "<bash-input>", "</bash-input>") {
                return Some(tidy(&format!("! {cmd}")));
            } else if !text.trim().is_empty()
                && !text.trim_start().starts_with('<')
                && !text.starts_with("[Request interrupted")
            {
                return Some(tidy(text));
            }
        }
    }
    command
}

fn between<'a>(text: &'a str, start: &str, end: &str) -> Option<&'a str> {
    let rest = &text[text.find(start)? + start.len()..];
    Some(&rest[..rest.find(end)?])
}

/// Give a session a name, the way Claude's own SDK does: one more line at the end of its file.
pub fn rename(id: &str, title: &str) -> Result<(), String> {
    let Some(path) = file_of(id) else { return Ok(()) }; // No messages yet, so no file yet.
    let line = json!({ "type": "custom-title", "customTitle": title, "sessionId": id });
    File::options()
        .append(true)
        .open(path)
        .and_then(|mut f| f.write_all(format!("{line}\n").as_bytes()))
        .map_err(|e| format!("Could not rename the session: {e}"))
}

/// To the Recycle Bin or Trash: the conversation, and the folder with its helpers' work.
pub fn remove(id: &str) -> Result<(), String> {
    let Some(path) = file_of(id) else { return Ok(()) };
    let folder = path.with_extension("");
    let mut all = vec![path];
    if folder.is_dir() {
        all.push(folder);
    }
    trash::delete_all(all).map_err(|e| format!("Could not move the session to the bin: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn part(text: &str) -> Vec<Value> {
        lines(text.as_bytes())
    }

    #[test]
    fn the_name_you_gave_wins() {
        let lines = part(concat!(
            r#"{"type":"user","message":{"content":"fix the bug"}}"#, "\n",
            r#"{"type":"custom-title","customTitle":"Mine"}"#, "\n",
            r#"{"type":"ai-title","aiTitle":"Claude's"}"#, "\n",
        ));
        assert_eq!(title(&lines, &lines).unwrap(), "Mine");
    }

    #[test]
    fn guesses_how_long_a_conversation_is() {
        let tall = |line: Value| height(&line, 24);
        assert_eq!(tall(json!({ "type": "user", "message": { "content": "hello" } })), 2);
        let parts = json!([{ "type": "text", "text": "one\ntwo, which goes on to the next line" }, { "type": "thinking" }]);
        assert_eq!(tall(json!({ "type": "assistant", "message": { "content": parts } })), 4);
        assert_eq!(tall(json!({ "type": "user", "isMeta": true, "message": { "content": "hidden" } })), 0);
        assert_eq!(tall(json!({ "type": "summary" })), 0);
    }

    #[test]
    fn counts_only_what_was_added() {
        let dir = std::env::temp_dir().join(format!("armstrong-count-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a.jsonl");
        let id = |n: u32| format!("00000000-0000-4000-8000-{n:012}");
        let said = |n: u32, text: &str| json!({ "type": "user", "uuid": id(n), "message": { "content": text } }).to_string() + "\n";
        let summary = json!({ "subtype": "compact_boundary", "uuid": id(9), "compactMetadata": { "preservedSegment": { "headUuid": id(3) } } });
        let lines: Vec<String> = vec![said(1, "one"), said(2, "two\nlines"), said(3, "kept"), said(4, "also kept"), summary.to_string() + "\n", said(5, "after")];
        let whole = |cols| {
            let mut c = Counted::new(file.clone(), cols);
            c.read_on();
            c.lines
        };
        let mut c = Counted::new(file.clone(), 24);
        let mut written = String::new();
        for line in &lines {
            // Half a line first, as when it is read while Claude writes it.
            let (start, end) = line.split_at(line.len() / 2);
            fs::write(&file, format!("{written}{start}")).unwrap();
            c.read_on();
            written.push_str(start);
            written.push_str(end);
            fs::write(&file, &written).unwrap();
            c.read_on();
            assert_eq!(c.lines, whole(24));
        }
        // Two lines each before the summary: kept from the third one on, then one more.
        assert_eq!(c.lines, 2 + 2 + 2);
        // Made anew, and shorter.
        fs::write(&file, said(1, "one")).unwrap();
        c.read_on();
        assert_eq!(c.lines, 2);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn continued_only_when_nothing_was_said_after() {
        let next = "00000000-0000-4000-8000-000000000001";
        let moved = json!({ "type": "continued-in", "continuedInSessionId": next });
        let said = json!({ "type": "user" });
        assert_eq!(continued_in(&[said.clone(), moved.clone()]), Some(next));
        assert_eq!(continued_in(&[moved, said]), None);
    }

    #[test]
    fn a_session_in_the_background_without_words_is_not_listed() {
        let dir = std::env::temp_dir().join(format!("armstrong-moved-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let (one, two) = ("00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002");
        let file = |id: &str| dir.join(format!("{id}.jsonl"));
        let said = json!({ "type": "user", "message": { "content": "hello" } });
        let named = format!("{}\n{}\n", json!({ "type": "ai-title", "aiTitle": "T" }), json!({ "type": "agent-name", "agentName": "T" }));
        fs::write(file(one), format!("{said}\n{}\n", json!({ "type": "continued-in", "continuedInSessionId": two }))).unwrap();
        fs::write(file(two), &named).unwrap();
        assert_eq!(read(&file(one), one.into(), 0).unwrap().next.as_deref(), Some(two));
        assert_eq!(read(&file(two), two.into(), 0), None);
        fs::write(file(two), format!("{named}{said}\n")).unwrap();
        assert_eq!(read(&file(two), two.into(), 0).unwrap().title, "T");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn falls_back_to_the_first_real_prompt() {
        let lines = part(concat!(
            r#"{"type":"user","isMeta":true,"message":{"content":"hidden"}}"#, "\n",
            r#"{"type":"user","message":{"content":"<command-name>/clear</command-name>"}}"#, "\n",
            r#"{"type":"user","message":{"content":[{"type":"text","text":"hello\n  there"}]}}"#, "\n",
            r#"{"type":"user","mess"#,
        ));
        assert_eq!(title(&lines, &lines).unwrap(), "hello there");
        assert_eq!(title(&lines[..2], &lines[..2]).unwrap(), "/clear");
        assert_eq!(title(&[], &[]), None);
    }

    /// `node test/sessions.mjs` runs this and compares it with Claude's own SDK.
    #[test]
    #[ignore]
    fn print_lists() {
        for cwd in std::env::var("ARMSTRONG_LIST").unwrap().split('|') {
            println!("LIST {}", json!({ "cwd": cwd, "sessions": list(cwd) }));
        }
    }
}
