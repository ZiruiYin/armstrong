use super::{claude_word, from_claude, terminal_env};
use portable_pty::CommandBuilder;
use std::env;
use std::ffi::{OsString, c_void};
use std::os::windows::ffi::OsStringExt;
use std::os::windows::process::CommandExt;
use std::io;
use std::path::{Component, Path, PathBuf, Prefix};
use std::process::{Command, Output, Stdio};
use std::sync::LazyLock;
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::Security::{TOKEN_DUPLICATE, TOKEN_QUERY};
use windows_sys::Win32::System::Environment::{CreateEnvironmentBlock, DestroyEnvironmentBlock};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

pub const NAME: &str = "windows";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Your normal Windows environment, as a freshly opened PowerShell gets it. It is read from Windows
/// and not from the terminal that started Armstrong, so it does not matter where that was.
static ENV: LazyLock<Vec<(OsString, OsString)>> = LazyLock::new(|| {
    let mut vars = fresh_env().unwrap_or_else(|| {
        env::vars_os().filter(|(k, _)| !from_claude(&k.to_string_lossy())).collect()
    });
    vars.extend(terminal_env());
    vars
});

fn fresh_env() -> Option<Vec<(OsString, OsString)>> {
    let mut vars = Vec::new();
    // SAFETY: the block is only read up to its closing empty string, and freed once.
    unsafe {
        let mut token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY | TOKEN_DUPLICATE, &mut token) == 0 {
            return None;
        }
        let mut block: *mut c_void = std::ptr::null_mut();
        let ok = CreateEnvironmentBlock(&mut block, token, 0);
        CloseHandle(token);
        if ok == 0 {
            return None;
        }
        let mut at = block as *const u16;
        while *at != 0 {
            let mut len = 0;
            while *at.add(len) != 0 {
                len += 1;
            }
            let wide = std::slice::from_raw_parts(at, len);
            // A name may begin with '=', so the split starts at the second character.
            if let Some(eq) = wide.iter().skip(1).position(|&c| c == u16::from(b'=')) {
                vars.push((OsString::from_wide(&wide[..eq + 1]), OsString::from_wide(&wide[eq + 2..])));
            }
            at = at.add(len + 1);
        }
        DestroyEnvironmentBlock(block);
    }
    (!vars.is_empty()).then_some(vars)
}

fn var(name: &str) -> Option<&'static OsString> {
    ENV.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v)
}

fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "''"))
}

/// A normal PowerShell in `cwd`. With `claude`, it starts Claude first and stays open after it.
pub fn shell(cwd: &Path, claude: Option<&[String]>) -> CommandBuilder {
    let root = var("SystemRoot").cloned().unwrap_or_else(|| r"C:\Windows".into());
    let mut cmd = CommandBuilder::new(
        PathBuf::from(root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe"),
    );
    cmd.arg("-NoLogo");
    if let Some(args) = claude {
        cmd.arg("-NoExit");
        cmd.arg("-Command");
        cmd.arg(claude_line(args));
    }
    cmd.cwd(cwd);
    cmd.env_clear();
    for (k, v) in ENV.iter() {
        cmd.env(k, v);
    }
    cmd
}

fn claude_line(args: &[String]) -> String {
    let args: Vec<String> = args.iter().map(|a| quote(a)).collect();
    format!("& {} {}", claude_word(), args.join(" "))
}

/// Run Claude without a window and return what it printed.
pub fn run_claude(args: &[&str], cwd: &Path) -> io::Result<Output> {
    let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    Command::new("powershell.exe")
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"])
        .arg(format!("[Console]::OutputEncoding=[Text.Encoding]::UTF8; {}", claude_line(&args)))
        .current_dir(cwd)
        .env_clear()
        .envs(ENV.iter().map(|(k, v)| (k, v)))
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
}

pub fn claude_found() -> bool {
    env::var_os("ARMSTRONG_CLAUDE").is_some()
        || var("PATH").is_some_and(|path| {
            env::split_paths(path)
                .any(|dir| ["claude.exe", "claude.cmd"].iter().any(|f| dir.join(f).is_file()))
        })
}

/// Make `link` lead to `folder`. A junction, because that needs no special rights.
pub fn link_folder(folder: &Path, link: &Path) -> io::Result<()> {
    junction::create(folder, link)
}

/// A junction cannot lead to the network, also not through a drive letter.
pub fn can_link(folder: &Path) -> bool {
    let real = std::fs::canonicalize(folder).unwrap_or_default();
    !matches!(real.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::VerbatimUNC(..) | Prefix::UNC(..)))
}

/// Windows has no menu bar to set up.
pub fn menu(_app: &tauri::App) -> tauri::Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn environment_is_complete_and_clean() {
        assert!(var("PATH").is_some() && var("USERPROFILE").is_some() && var("SystemRoot").is_some());
        assert!(!ENV.iter().any(|(k, _)| k.to_string_lossy().starts_with("CLAUDE_CODE_SESSION")));
    }

    #[test]
    fn quotes_survive_powershell() {
        assert_eq!(quote(r"C:\it's here"), r"'C:\it''s here'");
    }
}
