//! Global skills from a folder of your choice.
//!
//! Claude cannot be told where your skills are. It does load them from `.claude/skills` in any folder
//! given with `--add-dir`. So it is given a folder of Armstrong's, where that name is a link to yours.
//!
//! Claude asks whether you trust a folder it is given, in every session, until you have said yes once
//! to a Claude that was started inside it. That answer is yours: Armstrong only reads it.

use super::sessions::real;
use super::{config_dir, counts_file};
use crate::platform;
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WayIn {
    /// The folder to give to Claude.
    pub path: PathBuf,
    pub trusted: bool,
}

/// Where Claude itself looks, in every project.
pub fn claudes_own() -> PathBuf {
    config_dir().join("skills")
}

pub fn same(a: &Path, b: &Path) -> bool {
    matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(a), Ok(b)) if a == b)
}

/// The skills in a folder: the name Claude knows each one by, and its file.
pub fn skills_in(folder: &Path) -> Vec<(String, PathBuf)> {
    fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let dir = entry.path();
            let file = dir.join("SKILL.md");
            // A plugin can also live in the skills folder. Claude lists that with the plugins.
            (file.is_file() && !dir.join(".claude-plugin").is_dir())
                .then(|| (entry.file_name().to_string_lossy().into(), file))
        })
        .collect()
}

/// How many skills are in this folder, or why it cannot be used.
pub fn look(folder: &Path) -> Result<usize, String> {
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("This folder is not there.".into());
    }
    if !platform::can_link(folder) {
        return Err("This folder is on the network. Choose one on this computer.".into());
    }
    Ok(skills_in(folder).len())
}

/// How Claude gets to the skills in `folder`. None when there is nothing to do: the folder is gone for
/// now, or Claude looks there already. `dir` is Armstrong's own folder.
pub fn way_in(dir: &Path, folder: &Path) -> Result<Option<WayIn>, String> {
    let Some(target) = real(&folder.to_string_lossy()) else { return Ok(None) };
    if same(folder, &claudes_own()) {
        return Ok(None);
    }
    // One for each folder, so that trusting one says nothing about the next. The last part is what
    // Claude puts before a skill whose name is already taken: `/global:tidy-up`.
    let path = dir.join("skills").join(short(&target)).join("global");
    let link = path.join(".claude").join("skills");
    if !same(&link, folder) {
        let made = fs::create_dir_all(path.join(".claude")).and_then(|()| platform::link_folder(folder, &link));
        // Two tabs can start at the same moment, and then the other one has made it.
        if !same(&link, folder) {
            let why = made.err().map_or("it does not lead there".into(), |e| e.to_string());
            return Err(format!("The global skills folder {} could not be used: {why}", folder.display()));
        }
    }
    // Claude remembers your answer by the path, so it always has to get the same one.
    let path = real(&path.to_string_lossy()).map_or(path, PathBuf::from);
    let trusted = trusts(&fs::read_to_string(counts_file()).unwrap_or_default(), &path);
    Ok(Some(WayIn { path, trusted }))
}

/// Always the same few letters for the same text, also in later versions (FNV-1a).
fn short(text: &str) -> String {
    let hash = text.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    format!("{hash:016x}")
}

/// Whether you told Claude that you trust this folder, or one around it.
fn trusts(claudes_notes: &str, path: &Path) -> bool {
    let notes: Value = serde_json::from_str(claudes_notes).unwrap_or_default();
    notes["projects"].as_object().is_some_and(|all| {
        all.iter()
            .filter(|(_, project)| project["hasTrustDialogAccepted"] == true)
            .any(|(at, _)| path.ancestors().any(|up| same(up, Path::new(at))))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn leads_to_the_chosen_folder_and_each_is_trusted_by_itself() {
        let dir = std::env::temp_dir().join(format!("armstrong-test-{}", uuid::Uuid::new_v4()));
        let (one, two, ours) = (dir.join("one"), dir.join("it's two"), dir.join("ours"));
        for (folder, skill) in [(&one, "a"), (&two, "b")] {
            fs::create_dir_all(folder.join(skill)).unwrap();
            fs::write(folder.join(skill).join("SKILL.md"), "").unwrap();
            fs::create_dir_all(folder.join("not a skill")).unwrap();
        }
        assert_eq!(look(&one), Ok(1));
        assert!(look(&dir.join("gone")).is_err() && look(Path::new("one")).is_err());
        assert_eq!(way_in(&ours, &dir.join("gone")), Ok(None));

        let (a, b) = (way_in(&ours, &one).unwrap().unwrap(), way_in(&ours, &two).unwrap().unwrap());
        assert_eq!(way_in(&ours, &one).unwrap().unwrap(), a);
        assert!(!a.trusted && !b.trusted);
        for (way, skill) in [(&a, "a"), (&b, "b")] {
            assert_eq!(skills_in(&way.path.join(".claude").join("skills"))[0].0, skill);
        }
        let key = a.path.to_string_lossy().replace('\\', "/");
        let notes = |yes: bool| json!({ "projects": { &key: { "hasTrustDialogAccepted": yes } } }).to_string();
        assert!(trusts(&notes(true), &a.path) && !trusts(&notes(false), &a.path) && !trusts(&notes(true), &b.path));
        assert!(!trusts("", &a.path));

        fs::remove_dir_all(&ours).unwrap();
        assert!(one.join("a").join("SKILL.md").is_file(), "removing Armstrong's folder must leave yours");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_short_name_never_changes() {
        assert_eq!(short("C:\\my skills"), short("C:\\my skills"));
        assert_eq!(short("a"), "af63dc4c8601ec8c");
    }
}
