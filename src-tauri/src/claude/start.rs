//! How a session is started: `claude` with the right words after it.

use super::{sessions, skills_folder};
use crate::platform;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

/// Boxes that were ticked or unticked by hand. Anything not mentioned follows Claude's settings.
#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Selection {
    skills: BTreeMap<String, bool>,
    plugins: BTreeMap<String, bool>,
    folders: BTreeMap<String, bool>,
    servers: BTreeMap<String, bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Start {
    session_id: String,
    /// Begin as a copy of this session.
    copy_of: Option<String>,
    /// A name given before the first message.
    name: Option<String>,
    /// Global skills that are not where Claude looks by itself.
    skills_folder: Option<String>,
    #[serde(default)]
    addons: Selection,
    /// Only to look at: your own hooks do not run for it, and it does not show up on your other devices.
    #[serde(default)]
    quiet: bool,
    /// Only to write down what you say: Claude's own way to talk to it, without anything else.
    #[serde(default)]
    listens: bool,
    /// It may not do anything at all. Only this side can say so.
    #[serde(skip)]
    no_tools: bool,
}

impl Selection {
    fn settings(&self) -> Map<String, Value> {
        let mut out = Map::new();
        if !self.skills.is_empty() {
            let skills: Map<String, Value> = self
                .skills
                .iter()
                .map(|(name, on)| (name.clone(), json!(if *on { "on" } else { "off" })))
                .collect();
            out.insert("skillOverrides".into(), skills.into());
        }
        if !self.plugins.is_empty() {
            out.insert("enabledPlugins".into(), json!(self.plugins));
        }
        // Claude has no switch for one session, but it does leave out the servers that are denied.
        let off: Vec<Value> =
            self.servers.iter().filter(|(_, on)| !**on).map(|(name, _)| json!({ "serverName": name })).collect();
        if !off.is_empty() {
            out.insert("deniedMcpServers".into(), off.into());
        }
        out
    }
}

impl Start {
    /// For a Claude that only has to write something down. Nobody looks at what it does, so it may do nothing.
    pub fn only_to_write(self) -> Self {
        Self { quiet: true, no_tools: true, ..self }
    }

    /// The words after `claude`. The session's choices, and where Claude tells what it does (`hooks`), go
    /// into a file in `dir`, Armstrong's own folder, never into Claude's settings.
    pub fn args(&self, dir: &Path, hooks: Option<Value>) -> Result<Vec<String>, String> {
        let id = self.session_id.as_str();
        if uuid::Uuid::try_parse(id).is_err() {
            return Err("That is not a session id.".into());
        }
        let mut args: Vec<String> = match &self.copy_of {
            // A copy that already has messages of its own is simply brought back.
            Some(from) if sessions::file_of(id).is_none() => {
                vec!["--resume".into(), from.clone(), "--fork-session".into(), "--session-id".into(), id.into()]
            }
            _ if sessions::file_of(id).is_some() => vec!["--resume".into(), id.into()],
            _ => vec!["--session-id".into(), id.into()],
        };
        if let Some(name) = self.name.as_ref().filter(|_| args[0] == "--session-id") {
            args.extend(["--name".into(), name.clone()]);
        }
        let mut settings = self.addons.settings();
        if self.quiet || self.listens {
            settings.insert("disableAllHooks".into(), true.into());
            settings.insert("remoteControlAtStartup".into(), false.into());
        } else if let Some(hooks) = hooks {
            settings.insert("hooks".into(), hooks);
        }
        if self.no_tools || self.listens {
            // Every tool has to ask first, also one that your settings or the project's allow. Nobody answers, so
            // it is refused. Taking the tools away would change what Claude is sent, and cost the whole conversation again.
            settings.insert("permissions".into(), json!({ "ask": ["*"] }));
        }
        if self.listens {
            // It writes while Space is held, and never sends by itself.
            settings.insert("voice".into(), json!({ "enabled": true, "mode": "hold", "autoSubmit": false }));
            // Without the cursor that goes up and down with your voice.
            settings.insert("prefersReducedMotion".into(), true.into());
            // It may be closed at once. In full screen Claude takes that for a crash, and after two of them it
            // turns full screen off for all your sessions.
            settings.insert("tui".into(), "default".into());
            args.push("--strict-mcp-config".into()); // No MCP servers have to start for this.
        }
        if !settings.is_empty() {
            let sessions = dir.join("sessions");
            let file = sessions.join(format!("{id}.json"));
            fs::create_dir_all(sessions)
                .and_then(|()| fs::write(&file, Value::from(settings).to_string()))
                .map_err(|e| format!("Could not save the selection: {e}"))?;
            args.extend(["--settings".into(), file.to_string_lossy().into_owned()]);
        }
        if let Some(folder) = &self.skills_folder
            && let Some(way_in) = skills_folder::way_in(dir, Path::new(folder))?
        {
            args.extend(["--add-dir".into(), way_in.path.to_string_lossy().into_owned()]);
        }
        for (folder, _) in self.addons.folders.iter().filter(|(_, on)| **on) {
            args.extend(["--plugin-dir".into(), folder.clone()]);
        }
        Ok(args)
    }
}

/// What its list in the terminal does not say about a command.
#[derive(Serialize, PartialEq, Debug)]
pub struct Extra {
    /// What it can be given.
    hint: String,
    /// Its other names, such as `cost` for `usage`.
    also: Vec<String>,
}

/// Claude tells other programs about its commands. It leaves out many that its own list shows, so that
/// list comes from its terminal, and only these extras from here.
pub fn command_hints(dir: &Path, cwd: &Path) -> Option<BTreeMap<String, Extra>> {
    let settings = dir.join("quiet.json");
    fs::create_dir_all(dir).and_then(|()| fs::write(&settings, r#"{"disableAllHooks":true}"#)).ok()?;
    let args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--strict-mcp-config", "--no-session-persistence", "--settings", settings.to_str()?];
    let ask = json!({ "type": "control_request", "request_id": "1", "request": { "subtype": "initialize" } });
    let said = platform::ask_claude(&args, cwd, &format!("{ask}\n"), |_| ()).ok()?;
    hints_in(&String::from_utf8_lossy(&said.stdout))
}

fn hints_in(said: &str) -> Option<BTreeMap<String, Extra>> {
    let answer = said.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).find(|l| l["type"] == "control_response")?;
    let commands = answer["response"]["response"]["commands"].as_array()?;
    let hint = |c: &Value| {
        let hint = match &c["argumentHint"] {
            Value::Array(all) => all.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" "),
            one => one.as_str().unwrap_or_default().trim().into(),
        };
        let also: Vec<String> = c["aliases"].as_array().into_iter().flatten().filter_map(|a| Some(a.as_str()?.to_string())).collect();
        (!hint.is_empty() || !also.is_empty()).then_some((c["name"].as_str()?.to_string(), Extra { hint, also }))
    };
    Some(commands.iter().filter_map(hint).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn choices_become_settings_for_one_session() {
        let start: Start = serde_json::from_value(json!({
            "sessionId": "00000000-0000-4000-8000-000000000001",
            "name": "Mine",
            "addons": {
                "skills": { "a": false, "b": true },
                "plugins": { "p@m": false },
                "folders": { "C:\\one": true, "C:\\two": false },
                "servers": { "notes": false, "search": true }
            }
        }))
        .unwrap();
        let dir = std::env::temp_dir().join("armstrong-test-start");
        let args = start.args(&dir, Some(json!({ "Stop": [] }))).unwrap();
        assert_eq!(args[..4], ["--session-id", "00000000-0000-4000-8000-000000000001", "--name", "Mine"]);
        assert_eq!(args[6..], ["--plugin-dir", "C:\\one"]);
        let saved: Value = serde_json::from_str(&fs::read_to_string(&args[5]).unwrap()).unwrap();
        assert_eq!(
            saved,
            json!({
                "skillOverrides": { "a": "off", "b": "on" },
                "enabledPlugins": { "p@m": false },
                "deniedMcpServers": [{ "serverName": "notes" }],
                "hooks": { "Stop": [] }
            })
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn nothing_chosen_means_claudes_own_settings() {
        let start: Start =
            serde_json::from_value(json!({ "sessionId": "00000000-0000-4000-8000-000000000002" })).unwrap();
        assert_eq!(start.args(Path::new("unused"), None).unwrap().len(), 2);
    }

    #[test]
    fn finds_what_commands_can_be_given() {
        let said = concat!(
            "noise\n",
            r#"{"type":"control_response","response":{"subtype":"success","response":{"commands":[{"name":"add-dir","argumentHint":"<path>"},{"name":"clear","argumentHint":"","aliases":["reset","new"]},{"name":"exit"}]}}}"#,
            "\n"
        );
        assert_eq!(hints_in(said).unwrap(), BTreeMap::from([
            ("add-dir".into(), Extra { hint: "<path>".into(), also: vec![] }),
            ("clear".into(), Extra { hint: String::new(), also: vec!["reset".into(), "new".into()] }),
        ]));
        assert_eq!(hints_in("nothing"), None);
    }

    #[test]
    fn a_look_at_claude_runs_no_hooks_and_shows_nowhere() {
        let start: Start =
            serde_json::from_value(json!({ "sessionId": "00000000-0000-4000-8000-000000000003", "quiet": true })).unwrap();
        let dir = std::env::temp_dir().join("armstrong-test-quiet");
        let args = start.args(&dir, Some(json!({ "Stop": [] }))).unwrap();
        assert_eq!(fs::read_to_string(&args[3]).unwrap(), r#"{"disableAllHooks":true,"remoteControlAtStartup":false}"#);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn one_that_listens_can_do_nothing_else() {
        let start: Start =
            serde_json::from_value(json!({ "sessionId": "00000000-0000-4000-8000-000000000004", "listens": true })).unwrap();
        let dir = std::env::temp_dir().join("armstrong-test-listens");
        let args = start.args(&dir, Some(json!({ "Stop": [] }))).unwrap();
        assert!(args.contains(&"--strict-mcp-config".to_string()));
        let file = &args[args.iter().position(|a| a == "--settings").unwrap() + 1];
        let settings: Value = serde_json::from_str(&fs::read_to_string(file).unwrap()).unwrap();
        assert_eq!(settings, json!({
            "disableAllHooks": true, "remoteControlAtStartup": false, "permissions": { "ask": ["*"] },
            "voice": { "enabled": true, "mode": "hold", "autoSubmit": false }, "prefersReducedMotion": true, "tui": "default",
        }));
        let _ = fs::remove_dir_all(dir);
    }
}
