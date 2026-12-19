//! What is open, in every window, and what comes back next time. One file, with a copy of the one
//! before it.
//!
//! Each window keeps a copy to draw from. It sends here what it changed, and hears what the others
//! changed. A project that is open belongs to one window, and only that window changes it.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// What each window has for itself: its panels, text size and the project it shows.
const VIEW: [&str; 3] = ["panels", "fontSize", "activeProject"];

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
pub struct Place {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct Window {
    pub id: String,
    #[serde(default)]
    pub place: Option<Place>,
    /// Which of Windows' virtual desktops it is on.
    #[serde(default)]
    pub desktop: Option<String>,
    #[serde(default)]
    view: Map<String, Value>,
}

/// What changed. Only the parts that are different. The screen has the same type in `model.ts`.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Patch {
    /// All of it. It is nobody else's business, so it is not passed on.
    #[serde(skip_serializing)]
    view: Option<Map<String, Value>>,
    /// Plugin folders and the skills folder. Null takes one away.
    shared: Map<String, Value>,
    /// The changed fields of each changed project, and all fields of a new one.
    projects: Vec<Map<String, Value>>,
    /// The projects of one window, from left to right.
    order: Vec<String>,
    /// Projects that were removed.
    gone: Vec<String>,
    /// Whole sessions. Null takes one away.
    sessions: Map<String, Value>,
    /// How many windows there are now.
    #[serde(skip_serializing_if = "Option::is_none")]
    windows: Option<usize>,
}

pub enum Claim {
    /// It is open in the window that asked, and this is how it is now.
    Yours(Value),
    /// It is open in this other window.
    Theirs(String),
}

#[derive(Default)]
struct Inside {
    windows: Vec<Window>,
    shared: Map<String, Value>,
    projects: Vec<Map<String, Value>>,
    sessions: Map<String, Value>,
    /// Nothing was ever saved: this is the first time.
    new: bool,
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

fn id_of(project: &Map<String, Value>) -> &str {
    project.get("id").and_then(Value::as_str).unwrap_or_default()
}

fn is_open(project: &Map<String, Value>) -> bool {
    project.get("open").and_then(Value::as_bool).unwrap_or_default()
}

fn put(all: &mut Map<String, Value>, changes: &Map<String, Value>) {
    for (key, value) in changes {
        if value.is_null() {
            all.remove(key);
        } else {
            all.insert(key.clone(), value.clone());
        }
    }
}

impl Inside {
    fn from_file(mut file: Value) -> Self {
        let Value::Object(mut shared) = file["screen"].take() else { return Self::first() };
        let view = VIEW.iter().filter_map(|k| Some((k.to_string(), shared.remove(*k)?))).collect();
        let projects = serde_json::from_value(shared.remove("projects").unwrap_or_default());
        let sessions = serde_json::from_value(shared.remove("sessions").unwrap_or_default());
        let mut windows: Vec<Window> = serde_json::from_value(file["windows"].take()).unwrap_or_default();
        if windows.is_empty() {
            // Saved by a version that had one window.
            let place = serde_json::from_value(file["window"].take()).ok();
            windows.push(Window { id: "main".into(), place, desktop: None, view });
        }
        let mut inside = Self {
            windows,
            shared,
            projects: projects.unwrap_or_default(),
            sessions: sessions.unwrap_or_default(),
            new: false,
            changed: false,
        };
        // No open project without a window to show it.
        let first = inside.windows[0].id.clone();
        for at in 0..inside.projects.len() {
            if is_open(&inside.projects[at]) && inside.owner(id_of(&inside.projects[at])).is_none() {
                inside.projects[at].insert("window".into(), json!(first));
            }
        }
        inside
    }

    fn first() -> Self {
        Self { windows: vec![Window { id: "main".into(), ..Window::default() }], new: true, ..Self::default() }
    }

    fn window(&mut self, id: &str) -> Option<&mut Window> {
        self.windows.iter_mut().find(|w| w.id == id)
    }

    /// The window in which this project is open.
    fn owner(&self, project: &str) -> Option<&str> {
        let project = self.projects.iter().find(|p| id_of(p) == project && is_open(p))?;
        let window = project.get("window")?.as_str()?;
        self.windows.iter().any(|w| w.id == window).then_some(window)
    }

    /// The same as `apply` in `model.ts`.
    fn apply(&mut self, patch: &Patch) {
        put(&mut self.shared, &patch.shared);
        put(&mut self.sessions, &patch.sessions);
        self.projects.retain(|p| !patch.gone.iter().any(|id| id == id_of(p)));
        for changed in &patch.projects {
            match self.projects.iter_mut().find(|p| id_of(p) == id_of(changed)) {
                Some(project) => project.extend(changed.clone()),
                None => self.projects.push(changed.clone()),
            }
        }
        // They change places among themselves. The other projects stay where they are.
        let named: HashSet<&str> = patch.order.iter().map(String::as_str).collect();
        let places: Vec<usize> = (0..self.projects.len()).filter(|&i| named.contains(id_of(&self.projects[i]))).collect();
        let mut sorted: Vec<_> = places.iter().map(|&i| self.projects[i].clone()).collect();
        sorted.sort_by_key(|p| patch.order.iter().position(|id| id == id_of(p)));
        for (at, project) in places.into_iter().zip(sorted) {
            self.projects[at] = project;
        }
    }

    fn screen(&self, view: &Map<String, Value>) -> Value {
        let mut all = self.shared.clone();
        all.extend(view.clone());
        all.insert("projects".into(), json!(self.projects));
        all.insert("sessions".into(), json!(self.sessions));
        Value::Object(all)
    }
}

impl Saved {
    pub fn open(dir: PathBuf) -> Self {
        let file = read(&dir.join("state.json")).or_else(|| read(&dir.join("state.before.json")));
        let inside = file.map_or_else(Inside::first, Inside::from_file);
        Self { dir, inside: Mutex::new(inside) }
    }

    /// Armstrong's own folder.
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Everything a window needs to draw itself. Nothing the first time.
    pub fn screen(&self, window: &str) -> Option<Value> {
        let mut inside = self.inside.lock().unwrap();
        let view = inside.window(window)?.view.clone();
        (!inside.new).then(|| inside.screen(&view))
    }

    /// Note what a window changed, and `tell` the others. They hear it in the order it happened,
    /// because nothing else can change until they were told.
    pub fn change(&self, window: &str, mut patch: Patch, tell: impl FnOnce(&Patch)) -> Result<(), String> {
        let mut inside = self.inside.lock().unwrap();
        let Some(from) = inside.window(window) else { return Ok(()) };
        if let Some(view) = patch.view.take() {
            from.view = view;
        }
        // Of a project in another window, only the defaults: a plugin folder that was dropped leaves them.
        for project in &mut patch.projects {
            if inside.owner(id_of(project)).is_some_and(|owner| owner != window) {
                project.retain(|key, _| key == "id" || key == "defaults");
            }
        }
        inside.apply(&patch);
        inside.new = false;
        tell(&patch);
        self.write(&mut inside)
    }

    /// Open a project in this window, unless another one has it.
    pub fn claim(&self, window: &str, project: &str, tell: impl FnOnce(&Patch)) -> Result<Claim, String> {
        let mut inside = self.inside.lock().unwrap();
        if let Some(owner) = inside.owner(project).filter(|owner| *owner != window) {
            return Ok(Claim::Theirs(owner.into()));
        }
        if inside.window(window).is_none() {
            return Err("This window is closing.".into());
        }
        let Some(found) = inside.projects.iter_mut().find(|p| id_of(p) == project) else {
            return Err("That project is not there any more.".into());
        };
        let mine = Map::from_iter([("id".into(), json!(project)), ("open".into(), json!(true)), ("window".into(), json!(window))]);
        found.extend(mine.clone());
        let now = Value::Object(found.clone());
        inside.changed = true;
        tell(&Patch { projects: vec![mine], ..Patch::default() });
        Ok(Claim::Yours(now))
    }

    pub fn windows(&self) -> Vec<Window> {
        self.inside.lock().unwrap().windows.clone()
    }

    pub fn has_window(&self, id: &str) -> bool {
        self.inside.lock().unwrap().window(id).is_some()
    }

    /// Another window: it looks like this one, a little lower and to the right, with no project yet.
    pub fn add_window(&self, like: &str, tell: impl FnOnce(&Patch)) -> Result<Window, String> {
        let mut inside = self.inside.lock().unwrap();
        let from = inside.window(like).cloned().unwrap_or_default();
        let mut new = Window { id: format!("w-{}", uuid::Uuid::new_v4()), desktop: None, ..from };
        new.place = new.place.map(|p| Place { x: p.x + 40, y: p.y + 40, maximized: false, ..p });
        new.view.insert("activeProject".into(), Value::Null);
        inside.windows.push(new.clone());
        tell(&Patch { windows: Some(inside.windows.len()), ..Patch::default() });
        self.write(&mut inside)?;
        Ok(new)
    }

    /// You are done with this window: its projects close. Says no to the last one, which comes back
    /// next time as it is.
    pub fn remove_window(&self, id: &str, tell: impl FnOnce(&Patch)) -> bool {
        let mut inside = self.inside.lock().unwrap();
        if inside.windows.len() < 2 {
            return false;
        }
        let closed = inside.projects.iter().filter(|p| inside.owner(id_of(p)) == Some(id)).map(|p| {
            Map::from_iter([("id".into(), json!(id_of(p))), ("open".into(), json!(false)), ("window".into(), Value::Null)])
        });
        let mut patch = Patch { projects: closed.collect(), ..Patch::default() };
        inside.windows.retain(|w| w.id != id);
        patch.windows = Some(inside.windows.len());
        inside.apply(&patch);
        tell(&patch);
        let _ = self.write(&mut inside);
        true
    }

    pub fn place(&self, window: &str) -> Option<Place> {
        self.inside.lock().unwrap().window(window)?.place
    }

    /// Windows move many times a second, so this only notes it. `save_places` writes it down.
    pub fn set_place(&self, window: &str, place: Place) {
        let mut inside = self.inside.lock().unwrap();
        if let Some(window) = inside.window(window)
            && window.place != Some(place)
        {
            window.place = Some(place);
            inside.changed = true;
        }
    }

    pub fn set_desktop(&self, window: &str, desktop: Option<String>) {
        let mut inside = self.inside.lock().unwrap();
        if let Some(window) = inside.window(window)
            && window.desktop != desktop
        {
            window.desktop = desktop;
            inside.changed = true;
        }
    }

    pub fn save_places(&self) {
        let mut inside = self.inside.lock().unwrap();
        // Before there is anything to come back to, the next start is still the first one.
        if inside.changed && !inside.new {
            let _ = self.write(&mut inside);
        }
    }

    fn write(&self, inside: &mut Inside) -> Result<(), String> {
        // `window`, and the first window's view in `screen`, are for 0.3.0 and older. Going back to one
        // of those shows every open project in one window.
        let first = &inside.windows[0];
        let all = json!({ "version": 1, "windows": inside.windows, "window": first.place, "screen": inside.screen(&first.view) });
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

    struct Dir(PathBuf);
    impl Dir {
        fn new() -> Self {
            Self(std::env::temp_dir().join(format!("armstrong-test-{}", uuid::Uuid::new_v4())))
        }
        fn open(&self) -> Saved {
            Saved::open(self.0.clone())
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn patch(value: Value) -> Patch {
        serde_json::from_value(value).unwrap()
    }
    fn change(saved: &Saved, window: &str, value: Value) {
        saved.change(window, patch(value), |_| ()).unwrap();
    }
    fn project(saved: &Saved, id: &str) -> Value {
        let screen = saved.screen(&saved.windows()[0].id).unwrap();
        screen["projects"].as_array().unwrap().iter().find(|p| p["id"] == id).unwrap().clone()
    }
    fn order(saved: &Saved) -> String {
        let screen = saved.screen(&saved.windows()[0].id).unwrap();
        screen["projects"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap()).collect()
    }
    /// Projects a, b and c, all closed, and a second window.
    fn two_windows(dir: &Dir) -> (Saved, String) {
        let saved = dir.open();
        change(&saved, "main", json!({
            "view": { "fontSize": 15, "activeProject": "a" },
            "projects": [{ "id": "a", "open": false }, { "id": "b", "open": false }, { "id": "c", "open": false }],
        }));
        let second = saved.add_window("main", |_| ()).unwrap().id;
        (saved, second)
    }
    fn gets(saved: &Saved, window: &str, project: &str) -> bool {
        matches!(saved.claim(window, project, |_| ()).unwrap(), Claim::Yours(_))
    }

    #[test]
    fn comes_back_even_after_damage() {
        let dir = Dir::new();
        let saved = dir.open();
        assert_eq!(saved.screen("main"), None);
        change(&saved, "main", json!({ "shared": { "n": 1 } }));
        change(&saved, "main", json!({ "shared": { "n": 2 } }));
        assert_eq!(dir.open().screen("main").unwrap()["n"], 2);
        fs::write(dir.0.join("state.json"), "{ half a fi").unwrap();
        assert_eq!(dir.open().screen("main").unwrap()["n"], 1);
    }

    #[test]
    fn what_one_window_saved_before_is_the_first_window() {
        let dir = Dir::new();
        fs::create_dir_all(&dir.0).unwrap();
        let place = json!({ "x": 80, "y": 60, "width": 900, "height": 700, "maximized": false });
        let old = json!({ "version": 1, "window": place, "screen": {
            "panels": { "left": true, "right": false }, "fontSize": 14, "activeProject": "b", "pluginFolders": ["p"],
            "projects": [{ "id": "a", "open": false }, { "id": "b", "open": true, "tabs": [{ "id": "t" }] }],
            "sessions": { "s": { "title": "One" } },
        } });
        fs::write(dir.0.join("state.json"), old.to_string()).unwrap();
        let saved = dir.open();
        assert_eq!(saved.windows().len(), 1);
        assert_eq!(saved.place("main").unwrap().width, 900);
        let mut expected = old["screen"].clone();
        expected["projects"][1]["window"] = json!("main");
        assert_eq!(saved.screen("main").unwrap(), expected);
        // And the older version can still read what this one writes.
        change(&saved, "main", json!({ "shared": { "pluginFolders": ["p", "q"] } }));
        let file = read(&dir.0.join("state.json")).unwrap();
        assert_eq!((&file["window"], &file["screen"]["activeProject"], &file["screen"]["fontSize"]), (&place, &json!("b"), &json!(14)));
    }

    #[test]
    fn a_project_is_open_in_one_window_only() {
        let dir = Dir::new();
        let (saved, second) = two_windows(&dir);
        assert!(gets(&saved, "main", "a") && gets(&saved, "main", "a") && gets(&saved, &second, "b"));
        assert!(matches!(saved.claim(&second, "a", |_| ()).unwrap(), Claim::Theirs(w) if w == "main"));
        assert!(matches!(saved.claim("main", "b", |_| ()).unwrap(), Claim::Theirs(w) if w == second));
        assert!(saved.claim("main", "not there", |_| ()).is_err());
        // Once it is closed, the other window can have it.
        change(&saved, "main", json!({ "projects": [{ "id": "a", "open": false, "window": null }] }));
        assert!(gets(&saved, &second, "a"));
    }

    #[test]
    fn two_windows_do_not_undo_each_other() {
        let dir = Dir::new();
        let (saved, second) = two_windows(&dir);
        assert!(gets(&saved, "main", "a") && gets(&saved, &second, "b"));
        change(&saved, "main", json!({ "projects": [{ "id": "a", "activeTab": "t1" }], "sessions": { "s1": { "title": "One" } } }));
        change(&saved, &second, json!({ "projects": [{ "id": "b", "activeTab": "t2" }], "sessions": { "s2": { "title": "Two" } } }));
        // Late news about a project that has moved on, and a plugin folder that was dropped.
        let mut told = Value::Null;
        let late = patch(json!({ "projects": [{ "id": "b", "open": false, "activeTab": "old", "defaults": { "folders": {} } }] }));
        saved.change("main", late, |p| told = json!(p)).unwrap();
        assert_eq!(told["projects"], json!([{ "id": "b", "defaults": { "folders": {} } }]));
        for saved in [saved, dir.open()] {
            assert_eq!(project(&saved, "a")["activeTab"], "t1");
            assert_eq!(project(&saved, "b")["activeTab"], "t2");
            assert_eq!(project(&saved, "b")["open"], true);
            let screen = saved.screen(&second).unwrap();
            assert_eq!((&screen["sessions"]["s1"]["title"], &screen["sessions"]["s2"]["title"]), (&json!("One"), &json!("Two")));
            // Each has its own view. A new window starts with the text size of the one it came from.
            assert_eq!((&screen["activeProject"], &screen["fontSize"]), (&Value::Null, &json!(15)));
            assert_eq!(saved.screen("main").unwrap()["activeProject"], "a");
        }
    }

    #[test]
    fn putting_projects_in_order_leaves_the_others_alone() {
        let dir = Dir::new();
        let (saved, _) = two_windows(&dir);
        change(&saved, "main", json!({ "order": ["c", "a"] }));
        assert_eq!(order(&saved), "cba");
        change(&saved, "main", json!({ "gone": ["b"], "projects": [{ "id": "d" }] }));
        assert_eq!(order(&saved), "cad");
    }

    #[test]
    fn closing_a_window_closes_its_projects_and_the_last_one_comes_back() {
        let dir = Dir::new();
        let (saved, second) = two_windows(&dir);
        assert!(gets(&saved, "main", "a") && gets(&saved, &second, "b"));
        assert_eq!(dir.open().windows().len(), 2);
        // The first window is nothing special.
        assert!(saved.remove_window("main", |_| ()));
        assert!(!saved.remove_window(&second, |_| ()));
        assert!(!saved.has_window("main"));
        change(&saved, "main", json!({ "projects": [{ "id": "a", "open": true }] }));
        for saved in [saved, dir.open()] {
            assert_eq!(saved.windows().iter().map(|w| w.id.clone()).collect::<Vec<_>>(), [second.clone()]);
            assert_eq!((&project(&saved, "a")["open"], &project(&saved, "b")["open"]), (&json!(false), &json!(true)));
        }
    }
}
