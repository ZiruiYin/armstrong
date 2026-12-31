// Armstrong is a window, not a console program: PowerShell gets its prompt back straight away.
#![windows_subsystem = "windows"]

mod claude;
mod files;
mod platform;
mod procs;
mod state;
mod tabs;

use claude::{addons, history, hooks::Hooks, live, recite::{self, Ask, Shaped}, sessions, skills_folder, start::{self, Start}, talk, workflows};
use serde::Serialize;
use serde_json::Value;
use state::{Claim, Patch, Place, Saved, Window};
use std::collections::{BTreeMap, HashSet};
use std::env;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tabs::Tabs;
use tauri::ipc::{Channel, InvokeBody, InvokeResponseBody, Request};
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;

/// The sessions running right now, as last seen.
#[derive(Default)]
struct Running(Mutex<live::Now>);

/// What looks at the sessions that run.
#[derive(Default)]
struct Eyes(Mutex<live::Watcher>);

/// The windows that can ask "Close anyway?". Before that, closing just closes.
#[derive(Default)]
struct ScreenReady(Mutex<HashSet<String>>);

/// The window you used last.
#[derive(Default)]
struct Front(Mutex<String>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Opening {
    screen: Option<Value>,
    /// How many windows there are.
    windows: usize,
    home: PathBuf,
    platform: &'static str,
    claude_found: bool,
    /// Where Claude itself looks for global skills.
    skills_home: PathBuf,
    running: live::Now,
    /// Set when this run is the automatic check: the folder it may play in.
    check: Option<PathBuf>,
}

#[tauri::command(async)]
fn opening(window: WebviewWindow, saved: State<Saved>, running: State<Running>, ready: State<ScreenReady>) -> Opening {
    ready.0.lock().unwrap().insert(window.label().into());
    Opening {
        screen: saved.screen(window.label()),
        windows: saved.windows().len(),
        home: dirs::home_dir().unwrap_or_default(),
        platform: platform::NAME,
        claude_found: platform::claude_found(),
        skills_home: skills_folder::claudes_own(),
        running: running.0.lock().unwrap().clone(),
        check: env::var_os("ARMSTRONG_CHECK").and_then(|f| Some(Path::new(&f).parent()?.to_owned())),
    }
}

/// Tells every window but this one what changed.
fn tell_others(app: &AppHandle, from: &str) -> impl FnOnce(&Patch) {
    move |patch| {
        let others = |to: &EventTarget| matches!(to, EventTarget::WebviewWindow { label } if label != from);
        let _ = app.emit_filter("changed", patch, others);
    }
}

#[tauri::command(async)]
fn save(app: AppHandle, window: WebviewWindow, patch: Patch, saved: State<Saved>) -> Result<(), String> {
    saved.change(window.label(), patch, tell_others(&app, window.label()))
}

/// Open a project in this window. If it is open in another one, that window comes forward and shows it.
#[tauri::command(async)]
fn claim_project(app: AppHandle, window: WebviewWindow, id: String, saved: State<Saved>) -> Result<Option<Value>, String> {
    match saved.claim(window.label(), &id, tell_others(&app, window.label()))? {
        Claim::Yours(project) => Ok(Some(project)),
        Claim::Theirs(owner) => {
            let _ = app.emit_to(&owner, "show-project", id);
            if let Some(window) = app.get_webview_window(&owner) {
                bring(&window);
            }
            Ok(None)
        }
    }
}

#[tauri::command(async)]
fn new_window(app: AppHandle, window: WebviewWindow, saved: State<Saved>) -> Result<(), String> {
    let new = saved.add_window(window.label(), tell_others(&app, ""))?;
    match open_window(&app, &new) {
        Ok(window) => to_front(&window),
        Err(e) => {
            saved.remove_window(&new.id, tell_others(&app, ""));
            return Err(format!("Could not open a window: {e}"));
        }
    }
    Ok(())
}

/// You are done with this window. Its sessions stop, and its projects wait under +. The last window
/// is Armstrong itself: that one comes back as it was.
#[tauri::command(async)]
fn close_window(app: AppHandle, window: WebviewWindow) {
    let label = window.label();
    if !app.state::<Saved>().remove_window(label, tell_others(&app, label)) {
        return quit(app, None);
    }
    let _ = window.hide();
    let tabs = app.state::<Tabs>();
    close_tabs(&app, &tabs.ids(Some(label)), || tabs.close_window(label));
    app.state::<ScreenReady>().0.lock().unwrap().remove(label);
    let _ = window.destroy();
}

#[derive(serde::Deserialize)]
struct Size {
    cols: u16,
    rows: u16,
}

#[tauri::command(async)]
fn tab_open(
    app: AppHandle,
    window: WebviewWindow,
    tabs: State<Tabs>,
    saved: State<Saved>,
    hooks: State<Hooks>,
    tab_id: String,
    cwd: String,
    size: Size,
    claude: Option<Start>,
    screen: Channel<InvokeResponseBody>,
    news: Channel<Value>,
) -> Result<u32, String> {
    if !Path::new(&cwd).is_dir() {
        return Err(format!("The folder {cwd} is not there any more."));
    }
    let args = claude.map(|c| c.args(saved.dir(), hooks.settings(&tab_id))).transpose()?;
    hooks.listen(&tab_id, move |v| drop(news.send(v)));
    let run = tabs.open(&app, window.label(), tab_id, Path::new(&cwd), (size.cols, size.rows), args.as_deref(), screen)?;
    if !saved.has_window(window.label()) {
        tabs.close_window(window.label()); // It closed while this was starting.
        return Err("This window is closing.".into());
    }
    Ok(run)
}

// The next four only pass a note on, so they are quick enough for the main thread.
#[tauri::command]
fn tab_write(tabs: State<Tabs>, tab_id: String, data: String) {
    tabs.write(&tab_id, data);
}

/// Holds Space down in a tab, or lets it go.
#[tauri::command]
fn tab_hold(tabs: State<Tabs>, tab_id: String, down: bool) {
    tabs.hold(&tab_id, down);
}

#[tauri::command]
fn tab_drawn(tabs: State<Tabs>, tab_id: String, run: u32, bytes: usize) {
    tabs.drawn(&tab_id, run, bytes);
}

#[tauri::command]
fn tab_resize(tabs: State<Tabs>, tab_id: String, size: Size) {
    tabs.resize(&tab_id, size.cols, size.rows);
}

#[tauri::command(async)]
fn tab_close(app: AppHandle, tabs: State<Tabs>, hooks: State<Hooks>, tab_id: String) {
    hooks.forget(&tab_id);
    close_tabs(&app, std::slice::from_ref(&tab_id), || tabs.close(&tab_id));
    // Nothing runs there now. When the tab starts again, what is seen there is news again.
    look(&app, |_| ());
}

/// Closes these tabs, in the way that `close` does, and stops what they have in the background.
fn close_tabs(app: &AppHandle, ids: &[String], close: impl FnOnce()) {
    let leave = |eyes: &mut live::Watcher| ids.iter().flat_map(|id| eyes.leave(id)).collect::<Vec<_>>();
    let behind = look(app, leave);
    std::thread::scope(|s| {
        s.spawn(|| live::stop(&behind));
        close();
    });
    leave(&mut app.state::<Eyes>().0.lock().unwrap()); // Seen once more while they were closing.
}

/// Your yes to something that Claude asked through its hooks. `input` has your answers, if it asked for those.
#[tauri::command]
fn allow(hooks: State<Hooks>, ask: u32, input: Value) {
    hooks.allow(ask, &input);
}

/// A question was answered in Claude's own terminal.
#[tauri::command]
fn let_go(hooks: State<Hooks>, ask: u32) {
    hooks.let_go(ask);
}

/// The end of a conversation, what was added `since`, or the part `before` a place in its file.
#[tauri::command(async)]
fn talk_read(id: String, since: Option<u64>, before: Option<u64>) -> Option<talk::Part> {
    talk::read(&id, since, before)
}

/// How a run of a workflow goes, and all that one of its agents was asked and answered.
#[tauri::command(async)]
fn workflow(id: String, run: String, task: String, since: u64) -> Option<workflows::Flow> {
    workflows::read(&id, &run, &task, since)
}

#[tauri::command(async)]
fn workflow_agent(id: String, run: String, agent: String) -> Option<workflows::Words> {
    workflows::words(&id, &run, &agent)
}

#[tauri::command(async)]
fn talk_picture(id: String, at: u64, nth: usize) -> Option<String> {
    talk::picture(&id, at, nth)
}

/// What you typed to Claude in this project before.
#[tauri::command(async)]
fn typed_before(cwd: String) -> Vec<String> {
    history::typed_in(&cwd)
}

#[tauri::command(async)]
fn claude_version() -> Option<String> {
    let said = platform::run_claude(&["--version"], &env::temp_dir()).ok()?.stdout;
    String::from_utf8_lossy(&said).split_whitespace().next().map(str::to_string)
}

/// What each of Claude's commands can be given, and its other names.
#[tauri::command(async)]
fn command_hints(cwd: String, saved: State<Saved>) -> BTreeMap<String, start::Extra> {
    start::command_hints(saved.dir(), Path::new(&cwd)).unwrap_or_default()
}

/// Turns what you said out loud into a prompt. `start` says what the session runs with, and `run` is a name to stop it by.
#[tauri::command]
async fn recite(app: AppHandle, run: String, cwd: String, start: Start, ask: Ask) -> Result<Shaped, String> {
    // It takes some seconds, so it gets a thread of its own.
    let shape = move || recite::shape(app.state::<Saved>().dir(), &run, Path::new(&cwd), start, &ask);
    tauri::async_runtime::spawn_blocking(shape).await.map_err(|e| e.to_string())?
}

#[tauri::command(async)]
fn recite_stop(run: String) {
    recite::stop(&run);
}

#[tauri::command(async)]
fn real_folder(path: String) -> Option<String> {
    sessions::real(&path)
}

#[tauri::command(async)]
fn project_files(cwd: String) -> Vec<String> {
    files::in_project(Path::new(&cwd))
}

#[tauri::command(async)]
fn folders(path: String) -> Vec<String> {
    files::folders_in(Path::new(&path))
}

/// Writes a pasted picture down and says where.
#[tauri::command(async)]
fn keep_picture(request: Request, saved: State<Saved>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("That is not a picture.".into()) };
    let kind = request.headers().get("kind").and_then(|k| k.to_str().ok()).unwrap_or_default();
    let file = files::keep_picture(saved.dir(), bytes, kind).map_err(|e| format!("Could not keep the picture: {e}"))?;
    Ok(file.to_string_lossy().into_owned())
}

#[tauri::command(async)]
fn session_lines(id: String, cols: usize) -> usize {
    sessions::lines_on_screen(&id, cols)
}

#[tauri::command(async)]
fn list_sessions(cwd: String) -> Vec<sessions::Session> {
    sessions::list(&cwd)
}

#[tauri::command(async)]
fn session_exists(id: String) -> bool {
    sessions::file_of(&id).is_some()
}

#[tauri::command(async)]
fn rename_session(id: String, title: String) -> Result<(), String> {
    sessions::rename(&id, &title)
}

#[tauri::command(async)]
fn remove_session(id: String, saved: State<Saved>) -> Result<(), String> {
    sessions::remove(&id)?;
    if uuid::Uuid::try_parse(&id).is_ok() {
        let _ = std::fs::remove_file(saved.dir().join("sessions").join(format!("{id}.json")));
    }
    Ok(())
}

#[tauri::command(async)]
fn list_addons(cwd: String, folders: Vec<String>, skills_folder: Option<String>) -> addons::Addons {
    addons::list(Path::new(&cwd), &folders, skills_folder.as_deref().map(Path::new))
}

#[tauri::command(async)]
fn look_in_skills_folder(path: String) -> Result<usize, String> {
    skills_folder::look(Path::new(&path))
}

#[tauri::command(async)]
fn skills_way_in(path: String, saved: State<Saved>) -> Result<Option<skills_folder::WayIn>, String> {
    skills_folder::way_in(saved.dir(), Path::new(&path))
}

#[tauri::command(async)]
fn read_plugin_folder(path: String) -> Result<addons::Addon, String> {
    addons::from_folder(&path)
}

/// Which of these folders are gone.
#[tauri::command(async)]
fn missing(paths: Vec<String>) -> Vec<String> {
    paths.into_iter().filter(|p| !Path::new(p).is_dir()).collect()
}

#[tauri::command(async)]
fn pick_folder(window: WebviewWindow, title: String, start: Option<String>) -> Option<String> {
    let mut dialog = window.dialog().file().set_title(title).set_parent(&window);
    if let Some(dir) = start {
        dialog = dialog.set_directory(dir);
    }
    let picked = dialog.blocking_pick_folder()?.into_path().ok()?;
    Some(picked.to_string_lossy().into_owned())
}

#[tauri::command(async)]
fn pick_files(window: WebviewWindow, title: String, start: Option<String>) -> Vec<String> {
    let mut dialog = window.dialog().file().set_title(title).set_parent(&window);
    if let Some(dir) = start {
        dialog = dialog.set_directory(dir);
    }
    let picked = dialog.blocking_pick_files().unwrap_or_default();
    picked.into_iter().filter_map(|f| Some(f.into_path().ok()?.to_string_lossy().into_owned())).collect()
}

#[tauri::command(async)]
fn open_link(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Only web links can be opened.".into());
    }
    open::that_detached(url).map_err(|e| e.to_string())
}

/// Every window closes, and they all come back next time.
#[tauri::command(async)]
fn quit(app: AppHandle, report: Option<String>) {
    if let (Some(report), Some(file)) = (report, env::var_os("ARMSTRONG_CHECK")) {
        let _ = std::fs::write(file, report);
    }
    note_desktops(&app);
    app.state::<Saved>().save_places();
    for window in app.webview_windows().values() {
        let _ = window.hide();
    }
    platform::stop_asking();
    let tabs = app.state::<Tabs>();
    close_tabs(&app, &tabs.ids(None), || tabs.close_all());
    app.exit(0);
}

/// Look which sessions are working, waiting or finished, and tell the screens when that changed.
fn look<T>(app: &AppHandle, then: impl FnOnce(&mut live::Watcher) -> T) -> T {
    let eyes = app.state::<Eyes>();
    let mut eyes = eyes.0.lock().unwrap();
    let now = eyes.look(&app.state::<Tabs>().shells());
    let running = app.state::<Running>();
    let mut before = running.0.lock().unwrap();
    if *before != now {
        before.clone_from(&now);
        let _ = app.emit("running", now);
    }
    then(&mut eyes)
}

/// Twice a second, as long as Armstrong runs.
fn watch(app: AppHandle) {
    std::thread::spawn(move || {
        for round in 1.. {
            look(&app, |_| ());
            if round % 10 == 0 {
                note_desktops(&app);
            }
            app.state::<Saved>().save_places();
            std::thread::sleep(Duration::from_millis(500));
        }
    });
}

fn note_place(window: &WebviewWindow) {
    let saved = window.state::<Saved>();
    if window.is_minimized().unwrap_or(true) {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let before = saved.place(window.label());
    let place = match (maximized, before) {
        // Keep the size it had before, to go back to.
        (true, Some(p)) => Place { maximized, ..p },
        _ => {
            let (Ok(at), Ok(size)) = (window.outer_position(), window.inner_size()) else { return };
            Place { x: at.x, y: at.y, width: size.width, height: size.height, maximized }
        }
    };
    saved.set_place(window.label(), place);
}

/// Windows does not say when a window goes to another virtual desktop, so this looks.
fn note_desktops(app: &AppHandle) {
    for (label, window) in app.webview_windows() {
        app.state::<Saved>().set_desktop(&label, platform::desktop_of(&window));
    }
}

/// Tests stay out of the way of whoever is using this computer: off the screen, and never in front.
fn away() -> bool {
    env::var_os("ARMSTRONG_AWAY").is_some()
}

fn to_front(window: &WebviewWindow) {
    if !away() {
        let _ = window.set_focus();
    }
}

fn bring(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    to_front(window);
}

/// `armstrong` was typed again: a window that you can already see, or else the one you used last.
fn bring_one(app: &AppHandle) {
    let windows = app.webview_windows();
    let last = windows.get(&*app.state::<Front>().0.lock().unwrap());
    let here = |w: &&WebviewWindow| platform::on_this_desktop(w);
    if let Some(window) = last.filter(here).or_else(|| windows.values().find(here)).or(last).or_else(|| windows.values().next()) {
        bring(window);
    }
}

/// Ask the window you used last to close them all. On a Mac, this is Quit in the menu bar.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn ask_to_quit(app: &AppHandle) {
    let last = app.state::<Front>().0.lock().unwrap().clone();
    if app.state::<ScreenReady>().0.lock().unwrap().contains(&last) {
        let _ = app.emit_to(last, "quit-asked", ());
    } else {
        let app = app.clone();
        std::thread::spawn(move || quit(app, None));
    }
}

/// Everything that was open last time.
fn open_windows(app: &AppHandle) -> tauri::Result<()> {
    let mut opened = Vec::new();
    for saved in app.state::<Saved>().windows() {
        let window = open_window(app, &saved)?;
        let left = saved.desktop.is_some_and(|desktop| platform::to_desktop(&window, &desktop));
        opened.push((left, window));
    }
    // In front comes one that stays on the desktop you are on, if there is one.
    opened.sort_by_key(|(left, _)| *left);
    if let Some((_, window)) = opened.first() {
        to_front(window);
    }
    Ok(())
}

fn open_window(app: &AppHandle, saved: &Window) -> tauri::Result<WebviewWindow> {
    let window = WebviewWindowBuilder::new(app, &saved.id, WebviewUrl::default())
        .title("Armstrong")
        .inner_size(1280.0, 840.0)
        .min_inner_size(640.0, 420.0)
        .center()
        .visible(false)
        .focused(false)
        .enable_clipboard_access()
        .build()?;
    if away() {
        let _ = window.set_skip_taskbar(true);
        window.set_position(PhysicalPosition::new(-20_000, -20_000))?;
    } else if let Some(p) = saved.place {
        // Only where a screen still is: the second one may be unplugged by now.
        let seen = window.available_monitors()?.iter().any(|m| {
            let (at, size) = (m.position(), m.size());
            let (right, bottom) = (at.x + size.width as i32, at.y + size.height as i32);
            p.x + 80 < right && p.x + p.width as i32 - 80 > at.x && p.y + 40 < bottom && p.y + 10 > at.y
        });
        window.set_size(PhysicalSize::new(p.width, p.height))?;
        if seen {
            window.set_position(PhysicalPosition::new(p.x, p.y))?;
        }
        if p.maximized {
            window.maximize()?;
        }
    }
    window.show()?;
    let own = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => note_place(&own),
        WindowEvent::Focused(true) => *own.state::<Front>().0.lock().unwrap() = own.label().into(),
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            if own.state::<ScreenReady>().0.lock().unwrap().contains(own.label()) {
                let _ = own.emit_to(own.label(), "close-asked", ());
            } else {
                let own = own.clone();
                std::thread::spawn(move || close_window(own.app_handle().clone(), own));
            }
        }
        _ => {}
    });
    Ok(window)
}

fn main() {
    let test_dir = env::var_os("ARMSTRONG_DATA_DIR").map(PathBuf::from);
    let mut app = tauri::Builder::default();
    if test_dir.is_none() {
        // Must come first: a second Armstrong only brings the first one forward. All windows belong to
        // one program, so that they agree on what is open where.
        app = app.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            let app = app.clone();
            std::thread::spawn(move || bring_one(&app));
        }));
    }
    app.plugin(tauri_plugin_dialog::init())
        .manage(Tabs::default())
        .manage(Running::default())
        .manage(Eyes::default())
        .manage(ScreenReady::default())
        .manage(Front::default())
        .manage(Hooks::open())
        .setup(move |app| {
            let dir = test_dir.unwrap_or_else(|| dirs::config_dir().unwrap_or_default().join("Armstrong"));
            files::drop_old_pictures(&dir);
            app.manage(Saved::open(dir));
            platform::menu(app)?;
            open_windows(app.handle())?;
            watch(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            opening,
            save,
            claim_project,
            new_window,
            close_window,
            tab_open,
            tab_write,
            tab_drawn,
            tab_hold,
            tab_resize,
            tab_close,
            allow,
            let_go,
            talk_read,
            talk_picture,
            workflow,
            workflow_agent,
            typed_before,
            claude_version,
            command_hints,
            recite,
            recite_stop,
            real_folder,
            project_files,
            folders,
            keep_picture,
            list_sessions,
            session_exists,
            session_lines,
            rename_session,
            remove_session,
            list_addons,
            look_in_skills_folder,
            skills_way_in,
            read_plugin_folder,
            missing,
            pick_folder,
            pick_files,
            open_link,
            quit
        ])
        .run(tauri::generate_context!())
        .expect("Armstrong could not start");
}
