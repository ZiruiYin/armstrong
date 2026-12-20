use super::{answer_of, claude_word, from_claude, terminal_env};
use portable_pty::CommandBuilder;
use std::env;
use std::ffi::OsString;
use std::path::Path;
use std::process::{Command, Output};
use std::sync::LazyLock;

pub const NAME: &str = "mac";

/// What macOS gave Armstrong. The login shell in each tab adds your own settings, such as PATH.
static ENV: LazyLock<Vec<(OsString, OsString)>> = LazyLock::new(|| {
    let mut vars: Vec<(OsString, OsString)> =
        env::vars_os().filter(|(k, _)| !from_claude(&k.to_string_lossy())).collect();
    vars.push(("TERM".into(), "xterm-256color".into()));
    if env::var_os("LANG").is_none() {
        vars.push(("LANG".into(), "en_US.UTF-8".into()));
    }
    vars.extend(terminal_env());
    vars
});

fn login_shell() -> String {
    env::var("SHELL").ok().filter(|s| Path::new(s).is_file()).unwrap_or_else(|| "/bin/zsh".into())
}

fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', r"'\''"))
}

/// Your login shell in `cwd`. With `claude`, it starts Claude first and stays open after it.
pub fn shell(cwd: &Path, claude: Option<&[String]>) -> CommandBuilder {
    let shell = login_shell();
    let mut cmd = CommandBuilder::new(&shell);
    cmd.arg("-l");
    cmd.arg("-i");
    if let Some(args) = claude {
        cmd.arg("-c");
        cmd.arg(format!("{}; exec {} -l -i", claude_line(args), quote(&shell)));
    }
    cmd.cwd(cwd);
    cmd.env_clear();
    for (k, v) in ENV.iter() {
        cmd.env(k, v);
    }
    // So a folder that is a link keeps its own name in the prompt, as after `cd`.
    cmd.env("PWD", cwd);
    cmd
}

fn claude_line(args: &[String]) -> String {
    let args: Vec<String> = args.iter().map(|a| quote(a)).collect();
    format!("{} {}", claude_word(), args.join(" "))
}

fn in_login_shell(line: &str, cwd: &Path, input: &str, began: impl FnOnce(u32)) -> std::io::Result<Output> {
    answer_of(
        Command::new(login_shell())
            .args(["-l", "-i", "-c", line])
            .current_dir(cwd)
            .env_clear()
            .envs(ENV.iter().map(|(k, v)| (k, v))),
        input,
        began,
    )
}

/// Run Claude without a window and return what it printed.
pub fn run_claude(args: &[&str], cwd: &Path) -> std::io::Result<Output> {
    ask_claude(args, cwd, "", |_| ())
}

/// The same, with something for it to read. `began` hears the number to stop it with.
pub fn ask_claude(args: &[&str], cwd: &Path, input: &str, began: impl FnOnce(u32)) -> std::io::Result<Output> {
    let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    in_login_shell(&claude_line(&args), cwd, input, began)
}

pub fn claude_found() -> bool {
    env::var_os("ARMSTRONG_CLAUDE").is_some()
        || dirs::home_dir().is_some_and(|h| h.join(".local/bin/claude").is_file())
        || in_login_shell("command -v claude", Path::new("/"), "", |_| ()).is_ok_and(|o| o.status.success())
}

/// Make `link` lead to `folder`.
pub fn link_folder(folder: &Path, link: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(folder, link)
}

pub fn can_link(_folder: &Path) -> bool {
    true
}

/// A Mac gives programs no say over its Spaces: windows open on the one you are looking at.
pub fn desktop_of(_window: &tauri::WebviewWindow) -> Option<String> {
    None
}

pub fn to_desktop(_window: &tauri::WebviewWindow, _desktop: &str) -> bool {
    false
}

pub fn on_this_desktop(_window: &tauri::WebviewWindow) -> bool {
    true
}

/// The menu bar. The usual one closes the window on Cmd+W, which here closes a session tab.
#[cfg(target_os = "macos")]
pub fn menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
    let quit = MenuItem::with_id(app, "quit", "Quit Armstrong", true, Some("Cmd+Q"))?;
    let first = Submenu::with_items(
        app,
        "Armstrong",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::fullscreen(app, None)?],
    )?;
    app.set_menu(Menu::with_items(app, &[&first, &edit, &window])?)?;
    // Quitting goes the same way as closing the last window, so the warning shows there too.
    app.on_menu_event(|app, event| {
        if event.id() == "quit" {
            crate::ask_to_quit(app);
        }
    });
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub fn menu(_app: &tauri::App) -> tauri::Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_survive_the_shell() {
        let said = in_login_shell(&format!("printf %s {}", quote("it's $HOME")), Path::new("/"), "", |_| ()).unwrap();
        assert!(String::from_utf8_lossy(&said.stdout).ends_with("it's $HOME"));
    }
}
