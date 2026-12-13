//! What was open last time. One file, with a copy of the one before it.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
pub struct Place {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(Default)]
struct Inside {
    /// Projects, tabs and panels. The screen decides what is in here.
    screen: Option<Value>,
    place: Option<Place>,
    changed: bool,
}

pub struct Saved {
    dir: PathBuf,
    inside: Mutex<Inside>,
}

fn read(path: &Path) -> Option<Value> {
    let value: Value = serde_json::from_str(&fs::read_to_string(path).ok()?).ok()?;
    (value["version"] == 1).then_some(value)
}

impl Saved {
    pub fn open(dir: PathBuf) -> Self {
        let file = read(&dir.join("state.json")).or_else(|| read(&dir.join("state.before.json")));
        let inside = file.map_or_else(Inside::default, |mut v| Inside {
            screen: Some(v["screen"].take()).filter(|s| s.is_object()),
            place: serde_json::from_value(v["window"].take()).ok(),
            changed: false,
        });
        Self { dir, inside: Mutex::new(inside) }
    }

    /// Armstrong's own folder.
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn screen(&self) -> Option<Value> {
        self.inside.lock().unwrap().screen.clone()
    }

    pub fn set_screen(&self, screen: Value) -> Result<(), String> {
        let mut inside = self.inside.lock().unwrap();
        inside.screen = Some(screen);
        self.write(&mut inside)
    }

    pub fn place(&self) -> Option<Place> {
        self.inside.lock().unwrap().place
    }

    /// Windows move many times a second, so this only notes it. `save_place` writes it down.
    pub fn set_place(&self, place: Place) {
        let mut inside = self.inside.lock().unwrap();
        if inside.place != Some(place) {
            inside.place = Some(place);
            inside.changed = true;
        }
    }

    pub fn save_place(&self) {
        let mut inside = self.inside.lock().unwrap();
        if inside.changed {
            let _ = self.write(&mut inside);
        }
    }

    fn write(&self, inside: &mut Inside) -> Result<(), String> {
        let all = json!({ "version": 1, "window": inside.place, "screen": inside.screen });
        let file = self.dir.join("state.json");
        let new = self.dir.join("state.new.json");
        // The new file is complete before it takes the old one's place.
        let done = fs::create_dir_all(&self.dir)
            .and_then(|()| fs::write(&new, format!("{all:#}")))
            .and_then(|()| {
                if read(&file).is_some() {
                    fs::copy(&file, self.dir.join("state.before.json"))?;
                }
                fs::rename(&new, &file)
            });
        inside.changed = done.is_err();
        done.map_err(|e| format!("Could not save what is open: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn comes_back_even_after_damage() {
        let dir = std::env::temp_dir().join(format!("armstrong-test-{}", uuid::Uuid::new_v4()));
        let saved = Saved::open(dir.clone());
        assert_eq!(saved.screen(), None);
        saved.set_screen(json!({ "n": 1 })).unwrap();
        saved.set_screen(json!({ "n": 2 })).unwrap();
        assert_eq!(Saved::open(dir.clone()).screen(), Some(json!({ "n": 2 })));
        fs::write(dir.join("state.json"), "{ half a fi").unwrap();
        assert_eq!(Saved::open(dir.clone()).screen(), Some(json!({ "n": 1 })));
        fs::remove_dir_all(dir).unwrap();
    }
}
