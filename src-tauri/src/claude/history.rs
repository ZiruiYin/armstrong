//! What you typed to Claude before in a project: the same list as the up arrow gives in Claude itself.

use super::{config_dir, sessions};
use serde_json::Value;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// The end of the file is enough: this is about what you typed lately.
const PART: u64 = 4 << 20;
const MOST: usize = 200;

/// Oldest first. Claude may have noted the folder as it was opened, or where a link to it leads.
pub fn typed_in(cwd: &str) -> Vec<String> {
    let real = sessions::real(cwd);
    read(&config_dir().join("history.jsonl"), &[cwd, real.as_deref().unwrap_or(cwd)])
}

fn read(file: &Path, names: &[&str]) -> Vec<String> {
    let Ok(mut file) = File::open(file) else { return vec![] };
    let start = file.metadata().map_or(0, |m| m.len()).saturating_sub(PART);
    let mut bytes = Vec::new();
    if file.seek(SeekFrom::Start(start)).and_then(|_| file.read_to_end(&mut bytes)).is_err() {
        return vec![];
    }
    let same = |a: &str, b: &str| a.trim_end_matches(['/', '\\']).eq_ignore_ascii_case(b.trim_end_matches(['/', '\\']));
    let mut all: Vec<String> = Vec::new();
    for line in String::from_utf8_lossy(&bytes).lines() {
        let Ok(line) = serde_json::from_str::<Value>(line) else { continue };
        if !line["project"].as_str().is_some_and(|p| names.iter().any(|n| same(p, n))) {
            continue;
        }
        let Some(text) = line["display"].as_str().map(|t| whole(t, &line["pastedContents"])) else { continue };
        if !text.trim().is_empty() && all.last() != Some(&text) {
            all.push(text);
        }
    }
    all.drain(..all.len().saturating_sub(MOST));
    all
}

/// A long text that was pasted stands there as "[Pasted text #1 +12 lines]", with the text itself beside it.
fn whole(text: &str, pasted: &Value) -> String {
    let mut text = text.to_string();
    for (number, paste) in pasted.as_object().into_iter().flatten() {
        let Some(content) = paste["content"].as_str().filter(|_| paste["type"] != "image") else { continue };
        let mark = format!("[Pasted text #{number}");
        if let Some(start) = text.find(&mark)
            && let Some(end) = text[start..].find(']')
        {
            text.replace_range(start..=start + end, content);
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_this_project_with_pasted_text_in_its_place() {
        let file = std::env::temp_dir().join(format!("armstrong-history-{}.jsonl", std::process::id()));
        let line = |text: &str, project: &str, pasted: Value| json!({ "display": text, "project": project, "pastedContents": pasted }).to_string();
        let lines = [
            line("first", r"C:\Work", json!({})),
            line("elsewhere", r"C:\Other", json!({})),
            line("first", r"c:\work\", json!({})),
            line("fix [Pasted text #1 +2 lines] now", r"C:\Work", json!({ "1": { "type": "text", "content": "a\nb" } })),
            r#"{"display":"half a li"#.into(),
        ];
        std::fs::write(&file, lines.join("\n")).unwrap();
        assert_eq!(read(&file, &[r"C:\Work"]), ["first", "fix a\nb now"]);
        assert_eq!(read(&file, &[r"C:\A link", r"C:\Other"]), ["elsewhere"]);
        std::fs::remove_file(&file).unwrap();
        assert!(read(&file, &[r"C:\Work"]).is_empty());
    }
}
