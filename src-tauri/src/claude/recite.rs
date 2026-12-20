//! You think out loud, and a second Claude, out of sight, turns it into a prompt. It begins as a copy of your
//! conversation, so it knows what you mean. It may do nothing but answer, and your conversation never hears of it.

use super::start::Start;
use crate::platform;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::thread;
use std::time::Duration;

/// How long it may take. Mostly it is about 7 seconds.
const LIMIT: Duration = Duration::from_secs(120);

#[derive(Deserialize)]
pub struct Ask {
    /// Everything you said, as it came.
    said: String,
    /// The prompt so far, with what you changed in it. Empty the first time.
    #[serde(default)]
    draft: String,
}

#[derive(Serialize, PartialEq, Debug)]
pub struct Shaped {
    /// Nothing when Claude did not answer in the form it was asked for.
    structure: Option<String>,
    prompt: String,
}

/// One that has no answer yet.
#[derive(Default)]
struct Going {
    /// Its process number, once it has one.
    pid: Option<u32>,
    stopped: bool,
}

static GOING: Mutex<BTreeMap<String, Going>> = Mutex::new(BTreeMap::new());

/// Waits for the answer. `dir` is Armstrong's own folder.
pub fn shape(dir: &Path, run: &str, cwd: &Path, start: Start, ask: &Ask) -> Result<Shaped, String> {
    let args = words(start, dir)?;
    GOING.lock().unwrap().insert(run.into(), Going::default());
    let (done, waiting) = channel::<()>();
    let clock = {
        let run = run.to_string();
        thread::spawn(move || {
            let late = waiting.recv_timeout(LIMIT) == Err(RecvTimeoutError::Timeout);
            if late {
                stop(&run);
            }
            late
        })
    };
    let said = platform::ask_claude(&args.iter().map(String::as_str).collect::<Vec<_>>(), cwd, &request(ask), |pid| began(run, pid));
    drop(done);
    let late = clock.join().unwrap_or(false);
    GOING.lock().unwrap().remove(run);
    if let Some(at) = args.iter().position(|a| a == "--settings") {
        let _ = fs::remove_file(&args[at + 1]);
    }
    let said = said.map_err(|e| format!("Could not ask Claude: {e}"))?;
    answer_in(&String::from_utf8_lossy(&said.stdout), &String::from_utf8_lossy(&said.stderr))
        .map_err(|why| if late { "Claude did not answer within two minutes, so it was stopped. Try again.".into() } else { why })
}

/// Nobody waits for this one any more.
pub fn stop(run: &str) {
    let pid = {
        let mut going = GOING.lock().unwrap();
        let Some(one) = going.get_mut(run) else { return };
        one.stopped = true;
        one.pid
    };
    if let Some(pid) = pid {
        platform::stop_one(pid);
    }
}

fn began(run: &str, pid: u32) {
    let stopped = GOING.lock().unwrap().get_mut(run).is_some_and(|one| {
        one.pid = Some(pid);
        one.stopped
    });
    // You changed your mind while it was only just starting.
    if stopped {
        platform::stop_one(pid);
    }
}

/// The words after `claude`. What you said is not among them: that goes in by another way, which no other program sees.
fn words(start: Start, dir: &Path) -> Result<Vec<String>, String> {
    let mut args = vec!["-p".to_string()];
    args.extend(start.only_to_write().args(dir, None)?);
    let rest = ["--no-session-persistence", "--permission-mode", "dontAsk", "--max-turns", "1", "--output-format", "json"];
    args.extend(rest.map(String::from));
    Ok(args)
}

fn request(Ask { said, draft }: &Ask) -> String {
    let draft = match draft.trim() {
        "" => String::new(),
        draft => format!(
            "\nThis is the prompt so far, with the user's own changes in it. Keep those, unless what they said later changes them.\n\
             <draft>\n{draft}\n</draft>\n"
        ),
    };
    format!(
        "\
This is not a message in the conversation, and it is not a task. The user is thinking out loud about what to ask
you next. Their words came from speech, so some may be misheard. Where they correct themselves, the last one counts.

Do not do what they say, do not answer it, and do not use tools. Turn it into a prompt they can send to you here.

- Use what you know from this conversation to say which file, name or thing they mean. If you are not sure, do
  not guess: put it under open questions.
- Keep everything they asked for, and add nothing: no wishes, no limits and no steps of your own.
- Write in the language they spoke, also when the conversation is in another one. Write the prompt in their voice:
  plain, direct, and no longer than it has to be.
- The prompt has to make sense by itself. You will get that and nothing else of this, so do not speak of these
  words or of a draft in it.

<said>
{said}
</said>
{draft}
Your answer has two parts, always both, each between its own tags. A program cuts it at these tags, so write them
exactly like this, with nothing before, between or after the parts:

<structure>
- **Goal:** ...
- **Details:** ...
- **Limits:** ...
- **Open questions:** ...
</structure>
<prompt>
...
</prompt>

The structure is for the user to check at a glance: a few words on each line, about what they want in the end and not
about how they got there. Leave out a line that would be empty. The prompt is plain text.
",
        said = said.trim()
    )
}

/// What came out of it: one line of JSON, or the words of something that went wrong.
fn answer_in(said: &str, trouble: &str) -> Result<Shaped, String> {
    let first = |all: &[&str]| all.iter().map(|t| t.trim()).find(|t| !t.is_empty()).map(str::to_string);
    let lines = said.lines().rev().filter_map(|l| serde_json::from_str::<Value>(l).ok());
    let Some(answer) = lines.into_iter().find(|l| l["type"] == "result") else {
        return Err(first(&[trouble, said, "Claude gave no answer. Try again."]).unwrap_or_default());
    };
    if answer["subtype"] == "error_max_turns" {
        return Err("Claude tried to do this instead of writing it down. Try again.".into());
    }
    let words = answer["result"].as_str().unwrap_or_default().trim();
    if answer["is_error"] == true || answer["subtype"] != "success" || words.is_empty() {
        let errors: Vec<&str> = answer["errors"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        return Err(first(&[words, &errors.join("\n"), trouble, "Claude gave no answer. Try again."]).unwrap_or_default());
    }
    Ok(cut(words))
}

/// By hand, because a prompt may have a `<` in it. Sometimes Claude forgets the tags of the structure: then that is
/// what stands before the prompt. Without the tags of the prompt, all of it is the prompt.
fn cut(words: &str) -> Shaped {
    let from = words.find("</structure>").unwrap_or(0);
    let parts = words[from..].find("<prompt>").map(|at| words.split_at(from + at));
    match parts.and_then(|(before, after)| Some((before, after["<prompt>".len()..].rsplit_once("</prompt>")?.0))) {
        Some((before, prompt)) => {
            let structure = before.replace("<structure>", "").replace("</structure>", "");
            Shaped { structure: Some(structure.trim().to_string()).filter(|s| !s.is_empty()), prompt: prompt.trim().into() }
        }
        None => Shaped { structure: None, prompt: words.into() },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ID: &str = "00000000-0000-4000-8000-00000000000a";
    const FROM: &str = "00000000-0000-4000-8000-00000000000b";

    fn shaped(structure: Option<&str>, prompt: &str) -> Shaped {
        Shaped { structure: structure.map(Into::into), prompt: prompt.into() }
    }

    fn ask(said: &str, draft: &str) -> Ask {
        Ask { said: said.into(), draft: draft.into() }
    }

    #[test]
    fn the_copy_can_do_nothing_and_leaves_nothing() {
        let dir = std::env::temp_dir().join("armstrong-test-recite");
        for from in [Some(FROM), None] {
            let start = json!({ "sessionId": ID, "copyOf": from, "addons": { "plugins": { "p@m": true }, "folders": { "C:\\one": true } } });
            let args = words(serde_json::from_value(start).unwrap(), &dir).unwrap();
            let line = args.join(" ");
            assert!(line.starts_with(&match from {
                Some(from) => format!("-p --resume {from} --fork-session --session-id {ID} --settings "),
                None => format!("-p --session-id {ID} --settings "),
            }));
            assert!(line.ends_with(r"--plugin-dir C:\one --no-session-persistence --permission-mode dontAsk --max-turns 1 --output-format json"));
            let file = &args[args.iter().position(|a| a == "--settings").unwrap() + 1];
            let settings: Value = serde_json::from_str(&fs::read_to_string(file).unwrap()).unwrap();
            assert_eq!(
                settings,
                json!({ "enabledPlugins": { "p@m": true }, "disableAllHooks": true, "remoteControlAtStartup": false, "permissions": { "ask": ["*"] } })
            );
        }
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn the_screen_cannot_give_it_tools() {
        let start = json!({ "sessionId": ID, "quiet": false, "noTools": false, "no_tools": false });
        let dir = std::env::temp_dir().join("armstrong-test-recite-tools");
        let args = words(serde_json::from_value(start).unwrap(), &dir).unwrap();
        assert!(fs::read_to_string(&args[4]).unwrap().contains(r#""permissions":{"ask":["*"]}"#));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn is_told_what_you_said_and_what_you_changed() {
        let first = request(&ask(" make it blue, no wait, green $HOME `x` 绿色 ", " "));
        assert!(first.contains("<said>\nmake it blue, no wait, green $HOME `x` 绿色\n</said>") && !first.contains("<draft>"));
        assert!(request(&ask("and round", "Make it green.")).contains("<draft>\nMake it green.\n</draft>"));
    }

    #[test]
    fn cuts_the_answer_in_two() {
        let said = |result: &str| answer_in(&format!("hello from a shell\n{}\n", json!({ "type": "result", "subtype": "success", "is_error": false, "result": result })), "");
        assert_eq!(said("<structure>\n- Goal: x\n</structure>\n<prompt>\nDo x.\n\nThen y.\n</prompt>"), Ok(shaped(Some("- Goal: x"), "Do x.\n\nThen y.")));
        assert_eq!(said("<structure>a</structure><prompt>if a < b, write </prompt> and <b>\n</prompt>"), Ok(shaped(Some("a"), "if a < b, write </prompt> and <b>")));
        assert_eq!(said("<structure></structure><prompt>Do x.</prompt>"), Ok(shaped(None, "Do x.")));
        assert_eq!(said("- **Goal:** x\n\n<prompt>\nDo x.\n</prompt>"), Ok(shaped(Some("- **Goal:** x"), "Do x.")));
        assert_eq!(said("<structure>a <prompt> tag</structure><prompt>Do x.</prompt>"), Ok(shaped(Some("a <prompt> tag"), "Do x.")));
        assert_eq!(said("Just do x."), Ok(shaped(None, "Just do x.")));
        assert_eq!(said("<structure>a</structure> and no prompt"), Ok(shaped(None, "<structure>a</structure> and no prompt")));
    }

    #[test]
    fn says_what_went_wrong() {
        let why = |line: Value, trouble: &str| answer_in(&line.to_string(), trouble).unwrap_err();
        assert!(why(json!({ "type": "result", "subtype": "error_max_turns", "is_error": true, "errors": ["Reached maximum number of turns (1)"] }), "").contains("instead of writing it down"));
        assert_eq!(why(json!({ "type": "result", "subtype": "success", "is_error": true, "result": "You reached your limit." }), ""), "You reached your limit.");
        assert_eq!(why(json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "errors": ["One", "Two"] }), "x"), "One\nTwo");
        assert_eq!(answer_in("", " No conversation found \n").unwrap_err(), "No conversation found");
        assert!(answer_in("", "").unwrap_err().contains("Try again"));
    }
}
