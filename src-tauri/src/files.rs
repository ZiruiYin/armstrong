//! Files and folders for the hints under what you type: `@` names a file, `/add-dir` a folder. And
//! pictures you paste, which Claude takes from a file.

use ignore::WalkBuilder;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// More would be slow to look through while you type.
const MOST: usize = 40_000;

/// The files and folders of a project, without what git leaves out. Folders end in a slash.
pub fn in_project(cwd: &Path) -> Vec<String> {
    let walk = WalkBuilder::new(cwd).hidden(false).require_git(false).filter_entry(|e| e.file_name() != ".git" && e.file_name() != "node_modules").build();
    let mut all: Vec<String> = walk
        .flatten()
        .filter_map(|e| {
            let name = e.path().strip_prefix(cwd).ok()?.to_str()?.replace('\\', "/");
            let folder = e.file_type().is_some_and(|t| t.is_dir());
            (!name.is_empty()).then(|| if folder { name + "/" } else { name })
        })
        .take(MOST)
        .collect();
    all.sort_by_cached_key(|f| (f.trim_end_matches('/').matches('/').count(), f.to_lowercase()));
    all
}

/// The folders in a folder, by name.
pub fn folders_in(path: &Path) -> Vec<String> {
    let mut all: Vec<String> = fs::read_dir(path)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|name| !name.starts_with(['.', '$']))
        .collect();
    all.sort_by_key(|name| name.to_lowercase());
    all
}

/// A pasted picture becomes a file, because Claude takes pictures by their place.
pub fn keep_picture(dir: &Path, bytes: &[u8], kind: &str) -> io::Result<PathBuf> {
    let kind = if ["png", "jpeg", "gif", "webp"].contains(&kind) { kind } else { "png" };
    let dir = dir.join("pictures");
    fs::create_dir_all(&dir)?;
    let file = dir.join(format!("{}.{kind}", uuid::Uuid::new_v4().simple()));
    fs::write(&file, bytes)?;
    Ok(file)
}

/// Claude has them in its own files by then.
pub fn drop_old_pictures(dir: &Path) {
    let old = |path: &Path| {
        let written = fs::metadata(path).and_then(|m| m.modified()).ok()?;
        (SystemTime::now().duration_since(written).ok()? > Duration::from_secs(3 * 24 * 3600)).then_some(())
    };
    for path in fs::read_dir(dir.join("pictures")).into_iter().flatten().flatten().map(|e| e.path()) {
        if old(&path).is_some() {
            let _ = fs::remove_file(path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_a_project_without_what_git_leaves_out() {
        let dir = std::env::temp_dir().join(format!("armstrong-files-{}", std::process::id()));
        for (file, text) in [(".gitignore", "built/\n"), ("src/main.rs", ""), ("built/out.js", ""), ("node_modules/a/index.js", ""), ("Read me.md", ""), (".github/build.yml", "")] {
            let path = dir.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        assert_eq!(in_project(&dir), [".github/", ".gitignore", "Read me.md", "src/", ".github/build.yml", "src/main.rs"]);
        assert_eq!(folders_in(&dir), ["built", "node_modules", "src"]);

        let picture = keep_picture(&dir, b"x", "../../exe").unwrap();
        assert!(picture.starts_with(dir.join("pictures")) && picture.extension().unwrap() == "png");
        drop_old_pictures(&dir);
        assert!(picture.is_file());
        fs::remove_dir_all(&dir).unwrap();
    }
}
