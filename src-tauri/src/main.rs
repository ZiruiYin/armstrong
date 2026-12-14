// Armstrong is a window, not a console program: PowerShell gets its prompt back straight away.
#![windows_subsystem = "windows"]

mod claude;
mod platform;
mod procs;
mod state;
mod tabs;

use claude::{addons, live, sessions, skills_folder, start::Start};
use serde::Serialize;
use serde_json::Value;
use state::{Place, Saved};
use std::env;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tabs::Tabs;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;

/// The sessions running right now, as last seen.
#[derive(Default)]
struct Running(Mutex<live::Now>);

/// Set once the screen can ask "Close anyway?". Before that, closing just closes.
#[derive(Default)]
struct ScreenReady(AtomicBool);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Opening {
    screen: Option<Value>,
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
fn opening(saved: State<Saved>, running: State<Running>, ready: State<ScreenReady>) -> Opening {
    ready.0.store(true, Ordering::Relaxed);
    Opening {
        screen: saved.screen(),
        home: dirs::home_dir().unwrap_or_default(),
        platform: platform::NAME,
        claude_found: platform::claude_found(),
        skills_home: skills_folder::claudes_own(),
        running: running.0.lock().unwrap().clone(),
        check: env::var_os("ARMSTRONG_CHECK").and_then(|f| Some(Path::new(&f).parent()?.to_owned())),
    }
}

#[tauri::command(async)]
fn save(screen: Value, saved: State<Saved>) -> Result<(), String> {
    saved.set_screen(screen)
}

#[derive(serde::Deserialize)]
struct Size {
    cols: u16,
    rows: u16,
}

#[tauri::command(async)]
fn tab_open(
    app: AppHandle,
    tabs: State<Tabs>,
    saved: State<Saved>,
    tab_id: String,
    cwd: String,
    size: Size,
    claude: Option<Start>,
    screen: Channel<InvokeResponseBody>,
) -> Result<u32, String> {
    if !Path::new(&cwd).is_dir() {
        return Err(format!("The folder {cwd} is not there any more."));
    }
    let args = claude.map(|c| c.args(saved.dir())).transpose()?;
    tabs.open(&app, tab_id, Path::new(&cwd), (size.cols, size.rows), args.as_deref(), screen)
}

// The next three only pass a note on, so they are quick enough for the main thread.
#[tauri::command]
fn tab_write(tabs: State<Tabs>, tab_id: String, data: String) {
    tabs.write(&tab_id, data);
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
fn tab_close(tabs: State<Tabs>, tab_id: String) {
    tabs.close(&tab_id);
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
fn open_link(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Only web links can be opened.".into());
    }
    open::that_detached(url).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn quit(app: AppHandle, report: Option<String>) {
    if let (Some(report), Some(file)) = (report, env::var_os("ARMSTRONG_CHECK")) {
        let _ = std::fs::write(file, report);
    }
    app.state::<Saved>().save_place();
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    app.state::<Tabs>().close_all();
    app.exit(0);
}

/// Watch which sessions are working, waiting or finished, and tell the screen when that changes.
fn watch(app: AppHandle) {
    std::thread::spawn(move || {
        let mut watcher = live::Watcher::default();
        loop {
            let now = watcher.look(&app.state::<Tabs>().shells());
            let running = app.state::<Running>();
            let mut before = running.0.lock().unwrap();
            if *before != now {
                before.clone_from(&now);
                let _ = app.emit("running", now);
            }
            drop(before);
            app.state::<Saved>().save_place();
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
    let before = saved.place();
    let place = match (maximized, before) {
        // Keep the size it had before, to go back to.
        (true, Some(p)) => Place { maximized, ..p },
        _ => {
            let (Ok(at), Ok(size)) = (window.outer_position(), window.inner_size()) else { return };
            Place { x: at.x, y: at.y, width: size.width, height: size.height, maximized }
        }
    };
    saved.set_place(place);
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

fn open_window(app: &tauri::App) -> tauri::Result<()> {
    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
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
    } else if let Some(p) = app.state::<Saved>().place() {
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
    to_front(&window);
    let own = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => note_place(&own),
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            if own.state::<ScreenReady>().0.load(Ordering::Relaxed) {
                let _ = own.emit("close-asked", ());
            } else {
                let app = own.app_handle().clone();
                std::thread::spawn(move || quit(app, None));
            }
        }
        _ => {}
    });
    Ok(())
}

fn main() {
    let test_dir = env::var_os("ARMSTRONG_DATA_DIR").map(PathBuf::from);
    let mut app = tauri::Builder::default();
    if test_dir.is_none() {
        // Must come first: a second Armstrong only brings the first one forward.
        app = app.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                to_front(&window);
            }
        }));
    }
    app.plugin(tauri_plugin_dialog::init())
        .manage(Tabs::default())
        .manage(Running::default())
        .manage(ScreenReady::default())
        .setup(move |app| {
            let dir = test_dir.unwrap_or_else(|| dirs::config_dir().unwrap_or_default().join("Armstrong"));
            app.manage(Saved::open(dir));
            platform::menu(app)?;
            open_window(app)?;
            watch(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            opening,
            save,
            tab_open,
            tab_write,
            tab_drawn,
            tab_resize,
            tab_close,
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
            open_link,
            quit
        ])
        .run(tauri::generate_context!())
        .expect("Armstrong could not start");
}
