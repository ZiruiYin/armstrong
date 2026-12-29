//! What Claude's own terminal says, letter for letter. Its file often has only the numbers and names, and the
//! terminal makes a sentence of them. These are those sentences. They were read from a real terminal, version
//! 2.1.358. `npm run test:words` lays both next to each other again, for a newer Claude.

use super::talk::{counted, inside, plain, str_of};
use serde_json::Value;
use std::path::Path;

pub const INTERRUPTED: &str = "Interrupted · What should Claude do instead?";
const REJECTED: &str = "Not run · rejected";

/* ---------- Numbers and places ---------- */

/// "5s", "1m 6s", "1h 2m 5s", "2d 4h 46m". Under a minute, Claude leaves off what is less than a second.
pub fn time(ms: u64) -> String {
    if ms < 60_000 {
        return format!("{}s", ms / 1000);
    }
    let s = (ms + 500) / 1000;
    let (d, h, m, s) = (s / 86_400, s / 3600 % 24, s / 60 % 60, s % 60);
    match (d, h) {
        (0, 0) => format!("{m}m {s}s"),
        (0, _) => format!("{h}h {m}m {s}s"),
        _ => format!("{d}d {h}h {m}m"),
    }
}

/// The time of something that was set beforehand: "45s", "30m", "1h 30m".
fn round_time(ms: u64) -> String {
    let s = ms / 1000;
    let all = [(s / 3600, "h"), (s / 60 % 60, "m"), (s % 60, "s")];
    all.iter().filter(|(n, _)| *n > 0).map(|(n, unit)| format!("{n}{unit}")).collect::<Vec<_>>().join(" ")
}

/// "512 bytes", "2KB", "52.6KB", "2.5MB".
pub fn size(bytes: u64) -> String {
    let part = |by: f64, unit: &str| format!("{}{unit}", format!("{:.1}", bytes as f64 / by).trim_end_matches(".0"));
    match bytes {
        0..1024 => format!("{bytes} bytes"),
        1024..1_048_576 => part(1024.0, "KB"),
        1_048_576..1_073_741_824 => part(1_048_576.0, "MB"),
        _ => part(1_073_741_824.0, "GB"),
    }
}

/// The place of a file as Claude says it: from the folder it works in, or else from yours.
pub fn place(path: &str, cwd: &str) -> String {
    let below = |folder: &str| {
        let rest = path.get(folder.len()..).filter(|_| !folder.is_empty() && path.is_char_boundary(folder.len()))?;
        let same = path[..folder.len()].replace('\\', "/").eq_ignore_ascii_case(&folder.replace('\\', "/"));
        rest.strip_prefix(['/', '\\']).filter(|_| same).map(str::to_string)
    };
    below(cwd.trim_end_matches(['/', '\\'])).unwrap_or_else(|| {
        let home = dirs::home_dir().unwrap_or_default();
        below(&home.to_string_lossy()).map_or_else(|| path.into(), |rest| format!("~{}{rest}", std::path::MAIN_SEPARATOR))
    })
}

/// "900", "19.2k", "1m": how Claude writes a number of tokens.
fn many(n: u64) -> String {
    let part = |by: u64, unit: &str| format!("{}{unit}", format!("{:.1}", ((n * 10 + by / 2) / by) as f64 / 10.0).trim_end_matches(".0"));
    match n {
        0..1000 => n.to_string(),
        1000..999_950 => part(1000, "k"),
        _ => part(1_000_000, "m"),
    }
}

fn name_of(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

fn first_line(text: &str) -> &str {
    text.trim().lines().next().unwrap_or_default().trim_end()
}

/* ---------- When a step did not go well ---------- */

/// What the terminal says about a tool when you said no, and when it failed. Empty where it has no words of its own
/// for that tool: then it says the same as for most others.
pub fn own_words(tool: &str, input: &Value, cwd: &str) -> (String, String) {
    let at = |key: &str| place(str_of(input, key), cwd);
    let (no, wrong) = match tool {
        "Edit" => (format!("Rejected update to {}", at("file_path")), "Couldn't edit file"),
        "Write" => (format!("Rejected write to {}", at("file_path")), "Couldn't write file"),
        "NotebookEdit" => {
            let how = input["edit_mode"].as_str().unwrap_or("replace");
            (format!("Rejected {how} cell in {} at cell {}", at("notebook_path"), str_of(input, "cell_id")), "Couldn't edit notebook")
        }
        "Workflow" => ("Dynamic workflow cancelled".into(), ""),
        // With words of yours, these say the same as without.
        "Bash" | "PowerShell" | "Agent" | "Task" => (INTERRUPTED.into(), ""),
        "Read" | "Grep" | "Glob" => (INTERRUPTED.into(), "failed"),
        _ => (String::new(), ""),
    };
    (no, wrong.into())
}

/// How a step ended that did not run, or not to its end.
pub struct Refused {
    /// It had begun when you stopped it.
    pub began: bool,
    /// It was you.
    pub yours: bool,
    pub short: String,
    pub why: String,
}

/// `line` is the line in the file, and `said` what Claude was told. Nothing when it ran and failed.
pub fn refused(line: &Value, said: &str) -> Option<Refused> {
    let other = |short: &str, why: String| Some(Refused { began: false, yours: false, short: short.into(), why });
    match str_of(line, "toolDenialKind") {
        "automode-unavailable" => other("Not run · auto mode's check had no usable answer", String::new()),
        "automode-blocked" => {
            let kind = said.split_once("Reason: ").and_then(|(_, rest)| rest.split_once(". If you have other tasks")).map(|(why, _)| format!("Auto mode: {why}"));
            other("Blocked by auto mode", kind.unwrap_or_default())
        }
        "permission-rule" => {
            let reason = line["toolRefusal"]["advice"].as_str().unwrap_or(said);
            other("Not run · permission denied", format!("Reason: {}", first_line(reason)))
        }
        kind => {
            // A rule of the settings that wanted a yes, where nobody could be asked, is written down as a no as well.
            let nobody = matches!(line["permissionDecision"]["source"].as_str(), Some(source) if source != "user_reject");
            if nobody || !(kind == "user-rejected" || said.starts_with("The user doesn't want to") || said.starts_with("[Request interrupted")) {
                return None;
            }
            let short = if said.contains("the user said:") { REJECTED } else { INTERRUPTED };
            Some(Refused { began: line["toolCallEnded"] == "stopped_during_run", yours: true, short: short.into(), why: String::new() })
        }
    }
}

/* ---------- What came of a step ---------- */

/// "Added 1 line, removed 2 lines".
pub fn changed(plus: usize, minus: usize) -> String {
    let lines = |n: usize| counted(n as u64, "line");
    match (plus, minus) {
        (0, 0) => String::new(),
        (plus, 0) => format!("Added {}", lines(plus)),
        (0, minus) => format!("Removed {}", lines(minus)),
        _ => format!("Added {}, removed {}", lines(plus), lines(minus)),
    }
}

pub fn wrote(result: &Value, cwd: &str) -> String {
    format!("Wrote {} to {}", counted(str_of(result, "content").lines().count() as u64, "line"), place(str_of(result, "filePath"), cwd))
}

/// "41 lines", "image (2KB)", "5 pages (9.4MB)".
pub fn read(result: &Value) -> String {
    let file = &result["file"];
    let big = file["originalSize"].as_u64().map(|n| format!(" ({})", size(n))).unwrap_or_default();
    if let Some(pages) = file["count"].as_u64() {
        return counted(pages, "page") + &big;
    }
    if !file["base64"].is_null() {
        return format!("{}{big}", if str_of(result, "type") == "pdf" { "PDF" } else { "image" });
    }
    file["numLines"].as_u64().map(|n| counted(n, "line")).unwrap_or_default()
}

pub fn found(result: &Value) -> String {
    let files = result["numFiles"].as_u64().unwrap_or_default();
    match (str_of(result, "mode"), result["numMatches"].as_u64(), result["content"].as_str()) {
        ("count", Some(all), _) => format!("{all} {} across {}", if all == 1 { "match" } else { "matches" }, counted(files, "file")),
        (_, _, Some(content)) if files == 0 => counted(result["numLines"].as_u64().unwrap_or(content.lines().count() as u64), "line"),
        _ => counted(files, "file"),
    }
}

/// "Did 1 search in 6s".
pub fn searched(result: &Value) -> Option<String> {
    let seconds = result["durationSeconds"].as_f64()?;
    let times = match result["searchCount"].as_u64() {
        Some(0) => return Some("Did no searches".into()),
        n => n.unwrap_or(1),
    };
    let all = if times == 1 { "Did 1 search".into() } else { format!("Did {times} searches") };
    Some(if seconds < 1.0 { all } else { format!("{all} in {}", time((seconds * 1000.0) as u64)) })
}

/// "Received 2KB (200 OK)".
pub fn fetched(result: &Value) -> Option<String> {
    let big = size(result["bytes"].as_u64()?);
    let code = format!("{} {}", result["code"].as_u64().map(|c| c.to_string()).unwrap_or_default(), str_of(result, "codeText"));
    Some(if code.trim().is_empty() { format!("Received {big}") } else { format!("Received {big} ({})", code.trim()) })
}

/// "Done (4 tool uses · 19.2k tokens · 13s)", of a helper that Claude waited for. What is nothing is left out.
pub fn helped(result: &Value) -> String {
    let get = |key: &str| result[key].as_u64().unwrap_or_default();
    let (uses, tokens, ms) = (get("totalToolUseCount"), get("totalTokens"), get("totalDurationMs"));
    let all = [(uses > 0).then(|| counted(uses, "tool use")), (tokens > 0).then(|| format!("{} tokens", many(tokens))), (ms >= 1000).then(|| time(ms))];
    let all = all.into_iter().flatten().collect::<Vec<_>>().join(" · ");
    if all.is_empty() { "Done".into() } else { format!("Done ({all})") }
}

/// Claude Code says this to Claude in the place of a report that comes as a message.
const ELSEWHERE: &str = "This agent's report was delivered to you as a message from";

/// What a helper reported, without what Claude Code adds to it for Claude.
pub fn report(result: &Value) -> String {
    if let Some(text) = result["handbackReport"]["text"].as_str() {
        return text.into();
    }
    let all = result["content"].as_array().into_iter().flatten().filter_map(|b| b["text"].as_str());
    all.filter(|t| !t.starts_with(ELSEWHERE) && !t.trim_start().starts_with("[Harness note, ")).collect::<Vec<_>>().join("\n")
}

pub fn watches(result: &Value) -> Option<String> {
    let ms = result["timeoutMs"].as_u64()?;
    let until = if ms == 0 || result["persistent"] == true { "no timeout".into() } else { format!("timeout {}", round_time(ms)) };
    Some(format!("Monitor started · task {} · {until}", str_of(result, "taskId")))
}

/// What was stopped. Of a long command, the terminal shows the first two lines.
pub fn stopped(command: &str) -> String {
    let lines: Vec<&str> = command.lines().collect();
    let cut = if lines.len() > 2 { "…" } else { "" };
    format!("{}{cut} · stopped", lines[..lines.len().min(2)].join("\n"))
}

/* ---------- What Claude Code itself says in between ---------- */

/// A sentence of the terminal's own: its sign, and the text that opens from it. `words`: that is written as Claude writes.
#[derive(Debug, Default, PartialEq)]
pub struct Told {
    pub icon: &'static str,
    pub text: String,
    pub more: String,
    pub words: bool,
    pub bad: bool,
    /// The terminal writes it in grey.
    pub soft: bool,
}

fn told(icon: &'static str, text: String, more: &str, words: bool) -> Told {
    Told { icon, text, more: more.trim_matches('\n').into(), words, bad: false, soft: false }
}

/// In a notice, these signs are written as a web page has them.
pub fn unescaped(text: &str) -> String {
    text.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

/// A notice about something that ran in the background.
pub fn notice(text: &str) -> Told {
    let get = |tag| unescaped(inside(text, tag).unwrap_or_default());
    let all = get("summary");
    let summary = first_line(&all);
    let sentence = match (summary.strip_prefix("Monitor event: "), get("event")) {
        (Some(about), event) if !event.is_empty() => format!("Monitor event: {} · {}", first_line(&event), about.trim_matches('"')),
        _ => match get("duration_ms").parse().ok().map(time) {
            Some(time) => format!("{summary} · {time}"),
            None => summary.into(),
        },
    };
    let icon = if summary.starts_with("Agent ") || summary.starts_with("Dynamic workflow ") { "branch" } else { "run" };
    let bad = matches!(get("status").as_str(), "failed" | "error");
    let result = Some(get("result")).filter(|r| !r.starts_with(ELSEWHERE)).unwrap_or_default();
    Told { bad, ..told(icon, sentence, &result, true) }
}

/// What was given to Claude, by you or by Claude Code. Nothing when the terminal does not say it either.
pub fn given(what: &Value, cwd: &str) -> Option<Told> {
    let get = |key: &str| str_of(what, key);
    let shown = || what["displayPath"].as_str().map_or_else(|| place(get("filename"), cwd), str::to_string);
    let list = |key: &str| what[key].as_array().map(Vec::as_slice).unwrap_or_default();
    Some(match get("type") {
        "file" | "already_read_file" => {
            let file = &what["content"]["file"];
            let Some(text) = file["content"].as_str() else {
                let big = file["originalSize"].as_u64().map(|n| format!(" ({})", size(n))).unwrap_or_default();
                return Some(told("picture", format!("Read {}{big}", shown()), "", false));
            };
            let more = if what["truncated"] == true { "+" } else { "" };
            let lines = file["numLines"].as_u64().unwrap_or(0).min(text.lines().count() as u64);
            told("file", format!("Read {} ({lines}{more} line{})", shown(), if lines == 1 && more.is_empty() { "" } else { "s" }), text, false)
        }
        "pdf_reference" => told("file", format!("Referenced PDF {} ({})", shown(), counted(what["pageCount"].as_u64().unwrap_or_default(), "page")), "", false),
        "directory" => told("folder", format!("Listed directory {}{}", shown().trim_end_matches(['/', '\\']), std::path::MAIN_SEPARATOR), get("content"), false),
        "nested_memory" => told("book", format!("Loaded {}", shown()), str_of(&what["content"], "content"), true),
        "compact_file_reference" => told("file", format!("Referenced file {}", shown()), "", false),
        "invoked_skills" => told("book", format!("Skills restored ({})", list("skills").iter().map(|s| str_of(s, "name")).collect::<Vec<_>>().join(", ")), "", false),
        "plan_file_reference" => told("list", format!("Plan file referenced ({})", place(get("planFilePath"), cwd)), get("planContent"), true),
        "task_status" => {
            let how = match get("status") {
                "running" => "still running in background",
                "completed" => "completed in background",
                "failed" => "failed",
                _ => return None,
            };
            Told { bad: how == "failed", ..told("run", format!("Task \"{}\" {how}", get("description")), get("deltaSummary"), false) }
        }
        "diagnostics" => {
            let files = list("files");
            let one = |file: &Value| -> Vec<String> {
                let uri = str_of(file, "uri");
                let all = file["diagnostics"].as_array().into_iter().flatten();
                let line = |d: &Value| format!("[Line {}:{}] {}", d["range"]["start"]["line"].as_u64().unwrap_or(0) + 1, d["range"]["start"]["character"].as_u64().unwrap_or(0) + 1, str_of(d, "message"));
                std::iter::once(format!("{}:", name_of(uri))).chain(all.map(line)).collect()
            };
            let count: usize = files.iter().map(|f| f["diagnostics"].as_array().map_or(0, Vec::len)).sum();
            if count == 0 {
                return None;
            }
            told("dots", format!("Found {} in {}", counted(count as u64, "new diagnostic issue"), counted(files.len() as u64, "file")), &files.iter().flat_map(one).collect::<Vec<_>>().join("\n"), false)
        }
        "selected_lines_in_ide" => {
            let line = |key: &str| what[key].as_u64().unwrap_or_default();
            let lines = (line("lineEnd") + 1).saturating_sub(line("lineStart"));
            told("file", format!("Selected {} from {} in {}", counted(lines, "line"), shown(), get("ideName")), get("content"), false)
        }
        "mcp_resource" => told("plug", format!("Read MCP resource {} from {}", get("name"), get("server")), "", false),
        _ => return None,
    })
}

/// A message from another Claude: a helper of this conversation, or another session. Of what a helper read in the web
/// for Claude, the terminal says nothing.
pub fn message_from(origin: &Value) -> Option<Told> {
    if origin["kind"] != "peer" || origin["webFetchReport"] == true {
        return None;
    }
    let body = origin["handbackReportText"].as_str().unwrap_or(str_of(origin, "body"));
    let who = origin["name"].as_str().or(origin["from"].as_str())?;
    Some(if origin["senderTaskId"].is_null() {
        told("branch", "Another Claude session sent a message:".into(), body, true)
    } else {
        Told { soft: true, ..told("branch", format!("Message from @{who}"), body, true) }
    })
}

/// How a message from a helper begins, as Claude gets it.
pub const FROM_HELPER: &str = "<agent-message from=\"";

/// A message from a helper that Claude has not read yet: which helper, and its own words. Claude Code puts a report in
/// a frame, and moves it in.
pub fn waits(text: &str) -> Option<(String, String)> {
    let (agent, rest) = text.strip_prefix(FROM_HELPER)?.split_once("\">")?;
    let body = rest.trim_end().strip_suffix("</agent-message>").unwrap_or(rest);
    let own = match body.split_once("The report follows:\n") {
        Some((frame, report)) if frame.contains("[Subagent hand-back]") => report.lines().map(|l| l.strip_prefix("  ").unwrap_or(l)).collect::<Vec<_>>().join("\n"),
        _ => body.into(),
    };
    Some((agent.into(), own.trim_matches('\n').into()))
}

/// What a hook of yours said, or how it went wrong. These are lines of their own, with everything in them.
pub fn from_hook(what: &Value) -> Option<String> {
    let name = str_of(what, "hookName");
    let said = |key: &str| plain(str_of(what, key).trim());
    let (head, text) = match str_of(what, "type") {
        "hook_non_blocking_error" => (format!("{name} hook failed"), said("stderr")),
        "hook_blocking_error" => (format!("{name} hook reported a problem"), plain(str_of(&what["blockingError"], "blockingError").trim())),
        "hook_system_message" => return Some(said("content")).filter(|s| !s.is_empty()).map(|s| format!("{name} says: {s}")),
        // Its terminal has no line for this one, but Claude stopped because of it.
        "hook_stopped_continuation" => return Some(said("message")).filter(|s| !s.is_empty()),
        _ => return None,
    };
    Some(if text.is_empty() { head } else { format!("{head}\n{text}") })
}

/// Lines of the file that are only for the record of Claude Code itself.
pub fn from_system(line: &Value) -> Option<String> {
    match str_of(line, "subtype") {
        "memory_saved" => {
            let n = line["writtenPaths"].as_array().map_or(0, Vec::len);
            Some(if n == 1 { "Saved 1 memory".into() } else { format!("Saved {n} memories") }).filter(|_| n > 0)
        }
        "agents_killed" => Some("Background agents stopped".into()),
        "stop_hook_summary" => {
            let errors: Vec<String> = line["hookErrors"].as_array().into_iter().flatten().filter_map(Value::as_str).map(plain).collect();
            let ran = counted(line["hookCount"].as_u64().unwrap_or(1), "stop hook");
            Some(format!("Ran {ran}\nStop hook reported a problem\n{}", errors.join("\n"))).filter(|_| !errors.is_empty())
        }
        _ => None,
    }
}

/// Tools of which the terminal shows nothing at all.
pub fn is_silent(tool: &str) -> bool {
    matches!(tool, "ToolSearch" | "Yield" | "ReadNotifications" | "ListAgents")
}

/// The folder a line was written in. Its own places begin there.
pub fn cwd_of(line: &Value) -> &str {
    line["cwd"].as_str().filter(|c| Path::new(c).is_absolute()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn says_times_and_sizes_as_claude_does() {
        let all: Vec<String> = [400, 5708, 59_900, 60_000, 65_900, 3_725_000, 190_000_000].map(time).into();
        assert_eq!(all, ["0s", "5s", "59s", "1m 0s", "1m 6s", "1h 2m 5s", "2d 4h 46m"]);
        assert_eq!([45_000, 1_800_000, 5_400_000].map(round_time), ["45s", "30m", "1h 30m"]);
        assert_eq!([512, 2048, 53_862, 2_621_440].map(size), ["512 bytes", "2KB", "52.6KB", "2.5MB"]);
    }

    #[test]
    fn says_places_from_the_folder_it_works_in() {
        assert_eq!(place("C:\\p\\one\\a\\b.md", "c:/p/one"), "a\\b.md");
        assert_eq!(place("/p/one/a.md", "/p/one/"), "a.md");
        assert_eq!(place("/p/one-more/a.md", "/p/one"), "/p/one-more/a.md");
        assert_eq!(place("/é", "/p"), "/é");
        let own = dirs::home_dir().unwrap().join("x.md");
        assert_eq!(place(&own.to_string_lossy(), "/p/one"), format!("~{}x.md", std::path::MAIN_SEPARATOR));
    }

    #[test]
    fn says_why_something_did_not_run() {
        let of = |line: Value, said: &str| refused(&line, said).map(|r| (r.yours, r.began, r.short, r.why));
        let other = |short: &str, why: &str| Some((false, false, short.to_string(), why.to_string()));
        assert_eq!(of(json!({ "toolDenialKind": "automode-unavailable" }), "x"), other("Not run · auto mode's check had no usable answer", ""));
        assert_eq!(of(json!({ "toolDenialKind": "automode-blocked" }), "Denied. Reason: [Irreversible Deletion]. If you have other tasks, go on."), other("Blocked by auto mode", "Auto mode: [Irreversible Deletion]"));
        assert_eq!(of(json!({ "toolDenialKind": "permission-rule" }), "First line.\nSecond."), other("Not run · permission denied", "Reason: First line."));
        assert_eq!(of(json!({ "toolDenialKind": "permission-rule", "toolRefusal": { "advice": "Use rm." } }), "x"), other("Not run · permission denied", "Reason: Use rm."));
        let yours = |began: bool, short: &str| Some((true, began, short.to_string(), String::new()));
        assert_eq!(of(json!({ "toolDenialKind": "user-rejected" }), "The user doesn't want to proceed. STOP"), yours(false, INTERRUPTED));
        assert_eq!(of(json!({ "toolDenialKind": "user-rejected", "toolCallEnded": "stopped_during_run" }), "STOP"), yours(true, INTERRUPTED));
        assert_eq!(of(json!({}), "The user doesn't want to proceed. To tell you how to proceed, the user said:\nLater"), yours(false, REJECTED));
        assert_eq!(of(json!({ "toolDenialKind": "user-rejected", "permissionDecision": { "source": "config" } }), "This command requires approval"), None);
        assert_eq!(of(json!({}), "Exit code 1"), None);
    }

    #[test]
    fn says_what_came_of_it() {
        assert_eq!([changed(1, 1), changed(2, 0), changed(0, 1)], ["Added 1 line, removed 1 line", "Added 2 lines", "Removed 1 line"]);
        assert_eq!(wrote(&json!({ "filePath": "/p/zero.md", "content": "" }), "/p"), "Wrote 0 lines to zero.md");
        assert_eq!(read(&json!({ "type": "parts", "file": { "originalSize": 9_849_249, "count": 5 } })), "5 pages (9.4MB)");
        assert_eq!(read(&json!({ "type": "image", "file": { "base64": "x", "originalSize": 2048 } })), "image (2KB)");
        assert_eq!(found(&json!({ "mode": "count", "numFiles": 2, "content": "a:1\nb:2", "numMatches": 3 })), "3 matches across 2 files");
        assert_eq!(found(&json!({ "mode": "count", "numFiles": 1, "content": "a:1", "numMatches": 1 })), "1 match across 1 file");
        assert_eq!(found(&json!({ "mode": "files_with_matches", "numFiles": 0 })), "0 files");
        let search = |s: f64, n: u64| searched(&json!({ "durationSeconds": s, "searchCount": n })).unwrap();
        assert_eq!([search(0.99, 1), search(1.6, 1), search(65.2, 1), search(0.6, 2), search(0.3, 0)], ["Did 1 search", "Did 1 search in 1s", "Did 1 search in 1m 5s", "Did 2 searches", "Did no searches"]);
        assert_eq!(fetched(&json!({ "bytes": 512, "code": 404, "codeText": "Not Found" })).unwrap(), "Received 512 bytes (404 Not Found)");
        assert_eq!(watches(&json!({ "taskId": "b9", "timeoutMs": 1_800_000, "persistent": false })).unwrap(), "Monitor started · task b9 · timeout 30m");
        assert_eq!(watches(&json!({ "taskId": "b9", "timeoutMs": 0, "persistent": true })).unwrap(), "Monitor started · task b9 · no timeout");
        assert_eq!([stopped("npm run dev"), stopped("one\ntwo\nthree")], ["npm run dev · stopped", "one\ntwo… · stopped"]);
    }

    #[test]
    fn says_what_a_helper_did() {
        let of = |uses: u64, tokens: u64, ms: u64| helped(&json!({ "totalToolUseCount": uses, "totalTokens": tokens, "totalDurationMs": ms }));
        assert_eq!([of(4, 19_152, 13_017), of(1, 900, 800), of(0, 1500, 3000)], ["Done (4 tool uses · 19.2k tokens · 13s)", "Done (1 tool use · 900 tokens)", "Done (1.5k tokens · 3s)"]);
        assert_eq!([1000, 1049, 99_950, 143_155, 999_949, 999_950, 1_234_567].map(many), ["1k", "1k", "100k", "143.2k", "999.9k", "1m", "1.2m"]);
        assert_eq!(of(0, 0, 0), "Done");
    }

    #[test]
    fn finds_the_report_of_a_helper() {
        let elsewhere = format!("{ELSEWHERE} \"a1\" (its SubagentHandback call). Read it there; it is not repeated here.");
        let note = "\n[Harness note, not part of the agent's report: WebFetch saved no files during this run.]";
        let blocks = |all: &[&str]| all.iter().map(|t| json!({ "type": "text", "text": t })).collect::<Vec<_>>();
        assert_eq!(report(&json!({ "handbackReport": { "text": "Two are broken." }, "content": blocks(&[&elsewhere, note]) })), "Two are broken.");
        assert_eq!(report(&json!({ "content": blocks(&[&elsewhere, note]) })), "");
        assert_eq!(report(&json!({ "content": blocks(&["One.", "Two.", note]) })), "One.\nTwo.");
        assert_eq!(notice(&format!("<summary>Agent \"Look\" finished</summary><result>{elsewhere}</result>")).more, "");
        assert_eq!(notice("<summary>Agent \"Look\" finished</summary><result>Fine.</result>").more, "Fine.");
        let own = |text: &str| waits(text).unwrap();
        assert_eq!(own("<agent-message from=\"a1\">\nHalf way.\n</agent-message>"), ("a1".into(), "Half way.".into()));
        assert_eq!(own("<agent-message from=\"a1\">\n[Subagent hand-back] The text below is the final report of a subagent. The report follows:\n  Two are broken:\n\n    - one\n</agent-message>").1, "Two are broken:\n\n  - one");
        assert_eq!(waits("next"), None);
    }

    #[test]
    fn says_what_ended_in_the_background() {
        let of = |text: &str| notice(text).text;
        assert_eq!(of("<status>completed</status><summary>Background command \"x\" completed (exit code 0)</summary>"), "Background command \"x\" completed (exit code 0)");
        assert_eq!(of("<summary>Agent \"Look\" finished</summary><result>Fine.</result><usage><duration_ms>6000</duration_ms></usage>"), "Agent \"Look\" finished · 6s");
        assert_eq!(of("<summary>Monitor event: \"errors in the build\"</summary>\n<event>error: x</event>"), "Monitor event: error: x · errors in the build");
        assert!(notice("<status>failed</status><summary>x</summary>").bad);
    }

    #[test]
    fn says_what_was_given_to_claude() {
        let of = |what: Value| given(&what, "/p").map(|t| t.text).unwrap_or_default();
        let file = |content: &str, lines: u64, cut: bool| of(json!({ "type": "file", "displayPath": "a.md", "truncated": cut, "content": { "file": { "content": content, "numLines": lines } } }));
        assert_eq!([file("One\nTwo\n", 3, false), file("One", 1, false), file("One\nTwo\n", 3, true)], ["Read a.md (2 lines)", "Read a.md (1 line)", "Read a.md (2+ lines)"]);
        assert_eq!(of(json!({ "type": "file", "displayPath": "map.png", "content": { "type": "image", "file": { "base64": "x", "originalSize": 2048 } } })), "Read map.png (2KB)");
        assert_eq!(of(json!({ "type": "directory", "displayPath": "research" })), format!("Listed directory research{}", std::path::MAIN_SEPARATOR));
        assert_eq!(of(json!({ "type": "invoked_skills", "skills": [{ "name": "a" }, { "name": "b" }] })), "Skills restored (a, b)");
        assert_eq!(of(json!({ "type": "plan_file_reference", "planFilePath": "/p/plans/x.md" })), "Plan file referenced (plans/x.md)");
        assert_eq!(of(json!({ "type": "task_status", "description": "Wait", "status": "running" })), "Task \"Wait\" still running in background");
        assert_eq!(of(json!({ "type": "task_status", "description": "Wait", "status": "killed" })), "");
        assert_eq!(of(json!({ "type": "selected_lines_in_ide", "displayPath": "a.ts", "ideName": "VS Code", "lineStart": 4, "lineEnd": 6 })), "Selected 3 lines from a.ts in VS Code");
        let two = json!({ "type": "diagnostics", "files": [{ "uri": "file:///p/a.ts", "diagnostics": [{ "message": "Wrong.", "range": { "start": { "line": 1, "character": 1 } } }] }] });
        assert_eq!(given(&two, "/p").unwrap(), told("dots", "Found 1 new diagnostic issue in 1 file".into(), "a.ts:\n[Line 2:2] Wrong.", false));
        assert_eq!(message_from(&json!({ "kind": "peer", "from": "ab5", "senderTaskId": "ab5", "body": "Half way." })).unwrap().text, "Message from @ab5");
        assert_eq!(message_from(&json!({ "kind": "peer", "from": "notes", "body": "Hello." })).unwrap().text, "Another Claude session sent a message:");
        assert_eq!(message_from(&json!({ "kind": "human" })), None);
        assert_eq!(message_from(&json!({ "kind": "peer", "from": "a1", "senderTaskId": "a1", "name": "web-fetch", "webFetchReport": true, "handbackReportText": "Not found." })), None);
    }

    #[test]
    fn says_what_hooks_and_claude_code_did() {
        assert_eq!(from_hook(&json!({ "type": "hook_non_blocking_error", "hookName": "PostToolUse:Bash", "stderr": "not found\n" })).unwrap(), "PostToolUse:Bash hook failed\nnot found");
        assert_eq!(from_hook(&json!({ "type": "hook_system_message", "hookName": "PostToolUse:Bash", "content": "Push" })).unwrap(), "PostToolUse:Bash says: Push");
        assert_eq!(from_system(&json!({ "subtype": "memory_saved", "writtenPaths": ["a", "b"] })).unwrap(), "Saved 2 memories");
        assert_eq!(from_system(&json!({ "subtype": "stop_hook_summary", "hookCount": 1, "hookErrors": ["Not yet"] })).unwrap(), "Ran 1 stop hook\nStop hook reported a problem\nNot yet");
        assert_eq!(from_system(&json!({ "subtype": "stop_hook_summary", "hookCount": 1, "hookErrors": [] })), None);
    }
}
