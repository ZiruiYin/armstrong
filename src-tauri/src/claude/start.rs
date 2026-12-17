//! How a session is started: `claude` with the right words after it.

use super::{sessions, skills_folder};
use serde::Deserialize;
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
}

impl Selection {
    fn settings(&self) -> Option<Value> {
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
        (!out.is_empty()).then(|| out.into())
    }
}

impl Start {
    /// The words after `claude`. The session's choices go into a file in `dir`, Armstrong's own folder,
    /// never into Claude's settings.
    pub fn args(&self, dir: &Path) -> Result<Vec<String>, String> {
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
        if let Some(settings) = self.addons.settings() {
            let sessions = dir.join("sessions");
            let file = sessions.join(format!("{id}.json"));
            fs::create_dir_all(sessions)
                .and_then(|()| fs::write(&file, settings.to_string()))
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
        let args = start.args(&dir).unwrap();
        assert_eq!(args[..4], ["--session-id", "00000000-0000-4000-8000-000000000001", "--name", "Mine"]);
        assert_eq!(args[6..], ["--plugin-dir", "C:\\one"]);
        let saved: Value = serde_json::from_str(&fs::read_to_string(&args[5]).unwrap()).unwrap();
        assert_eq!(
            saved,
            json!({
                "skillOverrides": { "a": "off", "b": "on" },
                "enabledPlugins": { "p@m": false },
                "deniedMcpServers": [{ "serverName": "notes" }]
            })
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn nothing_chosen_means_claudes_own_settings() {
        let start: Start =
            serde_json::from_value(json!({ "sessionId": "00000000-0000-4000-8000-000000000002" })).unwrap();
        assert_eq!(start.args(Path::new("unused")).unwrap().len(), 2);
    }
}
