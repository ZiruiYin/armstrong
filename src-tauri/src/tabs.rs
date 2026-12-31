//! One real terminal per tab: a shell on one side, the screen on the other.

use crate::platform;
use crate::procs::{end_family, wait_gone};
use portable_pty::{ChildKiller, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Condvar, Mutex, RwLock};
use std::thread;
use std::time::Duration;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager};

/// How much output may wait for the screen before the program in the tab has to pause.
const MOST_WAITING: usize = 2 * 1024 * 1024;

/// A held key comes again so often, and is let go after half an hour, whatever happens.
const AGAIN: Duration = Duration::from_millis(40);
const MOST_HELD: u32 = 30 * 60 * 25;

#[derive(Default)]
struct Flow {
    state: Mutex<(usize, bool)>, // bytes the screen has not drawn yet, and whether the tab closed
    changed: Condvar,
}

impl Flow {
    fn sent(&self, n: usize) {
        let mut s = self.state.lock().unwrap();
        s.0 += n;
        while s.0 > MOST_WAITING && !s.1 {
            s = self.changed.wait(s).unwrap();
        }
    }
    fn drawn(&self, n: usize) {
        let mut s = self.state.lock().unwrap();
        s.0 = s.0.saturating_sub(n);
        self.changed.notify_all();
    }
    fn close(&self) {
        self.state.lock().unwrap().1 = true;
        self.changed.notify_all();
    }
}

struct Tab {
    run: u32,
    /// The window that shows it.
    window: String,
    pid: u32,
    input: Sender<Vec<u8>>,
    master: Arc<Mutex<Option<Box<dyn MasterPty + Send>>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    flow: Arc<Flow>,
    /// Space is held down in it.
    held: AtomicBool,
}

impl Tab {
    fn end(&self) {
        self.held.store(false, Ordering::Relaxed);
        end_family(self.pid, |family| {
            self.flow.close();
            // Closing the terminal tells the programs inside to finish, like closing a window does.
            drop(self.master.lock().unwrap().take());
            #[cfg(not(windows))]
            let _ = self.killer.lock().unwrap().kill();
            wait_gone(family, Duration::from_secs(3));
            #[cfg(windows)]
            let _ = self.killer.lock().unwrap().kill();
        });
    }
}

#[derive(Default)]
pub struct Tabs {
    open: Mutex<HashMap<String, Arc<Tab>>>,
    runs: AtomicU32,
    /// Armstrong is closing: nothing may start any more. Closing waits for what is just starting.
    over: RwLock<bool>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Ended {
    tab_id: String,
    run: u32,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: 0, pixel_height: 0 }
}

impl Tabs {
    /// Start a shell for this tab. The number returned tells this run from a later one.
    pub fn open(
        &self,
        app: &AppHandle,
        window: &str,
        tab_id: String,
        cwd: &Path,
        (cols, rows): (u16, u16),
        claude: Option<&[String]>,
        screen: Channel<InvokeResponseBody>,
    ) -> Result<u32, String> {
        self.close(&tab_id);
        let over = self.over.read().unwrap();
        if *over {
            return Err("Armstrong is closing.".into());
        }
        let say = |e: &dyn std::fmt::Display| format!("Could not start a terminal: {e}");
        let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| say(&e))?;
        let mut child = pair.slave.spawn_command(platform::shell(cwd, claude)).map_err(|e| say(&e))?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| say(&e))?;
        let mut writer = pair.master.take_writer().map_err(|e| say(&e))?;

        let run = self.runs.fetch_add(1, Ordering::Relaxed) + 1;
        let flow = Arc::new(Flow::default());
        let master = Arc::new(Mutex::new(Some(pair.master)));
        let (input, typed) = channel::<Vec<u8>>();
        let tab = Arc::new(Tab {
            run,
            window: window.into(),
            pid: child.process_id().unwrap_or(0),
            input,
            master: master.clone(),
            killer: Mutex::new(child.clone_killer()),
            flow: flow.clone(),
            held: AtomicBool::new(false),
        });
        self.open.lock().unwrap().insert(tab_id.clone(), tab);
        drop(over);

        thread::spawn(move || {
            while let Ok(bytes) = typed.recv() {
                if writer.write_all(&bytes).and_then(|()| writer.flush()).is_err() {
                    return;
                }
            }
        });
        let reading = {
            let flow = flow.clone();
            thread::spawn(move || {
                let mut buf = vec![0; 64 * 1024];
                while let Ok(n) = reader.read(&mut buf) {
                    if n == 0 || screen.send(InvokeResponseBody::Raw(buf[..n].to_vec())).is_err() {
                        break;
                    }
                    flow.sent(n);
                }
                // Keep emptying it, or Windows waits forever when the terminal closes.
                while matches!(reader.read(&mut buf), Ok(n) if n > 0) {}
            })
        };
        let app = app.clone();
        thread::spawn(move || {
            let _ = child.wait();
            flow.close();
            master.lock().unwrap().take();
            let _ = reading.join();
            let tabs = app.state::<Tabs>();
            let mut open = tabs.open.lock().unwrap();
            // A tab that was closed on purpose is no longer in the list. Only a shell that ended by
            // itself is news.
            if open.get(&tab_id).is_some_and(|t| t.run == run) {
                open.remove(&tab_id);
                drop(open);
                let _ = app.emit("tab-ended", Ended { tab_id, run });
            }
        });
        Ok(run)
    }

    fn get(&self, tab_id: &str) -> Option<Arc<Tab>> {
        self.open.lock().unwrap().get(tab_id).cloned()
    }

    pub fn write(&self, tab_id: &str, data: String) {
        if let Some(tab) = self.get(tab_id) {
            let _ = tab.input.send(data.into_bytes());
        }
    }

    /// Hold Space down in a tab, or let it go. A terminal only knows a held key by its coming again and again. That is
    /// done here, because the clock of the screen goes slowly when its window is out of sight.
    pub fn hold(&self, tab_id: &str, down: bool) {
        let Some(tab) = self.get(tab_id) else { return };
        if tab.held.swap(down, Ordering::Relaxed) || !down {
            return;
        }
        thread::spawn(move || {
            for _ in 0..MOST_HELD {
                if !tab.held.load(Ordering::Relaxed) || tab.input.send(b" ".to_vec()).is_err() {
                    break;
                }
                thread::sleep(AGAIN);
            }
        });
    }

    pub fn drawn(&self, tab_id: &str, run: u32, bytes: usize) {
        if let Some(tab) = self.get(tab_id).filter(|t| t.run == run) {
            tab.flow.drawn(bytes);
        }
    }

    pub fn resize(&self, tab_id: &str, cols: u16, rows: u16) {
        if let Some(tab) = self.get(tab_id)
            && let Some(master) = tab.master.lock().unwrap().as_ref()
        {
            let _ = master.resize(size(cols, rows));
        }
    }

    /// End the shell and everything it started. Returns when they are gone.
    pub fn close(&self, tab_id: &str) {
        let tab = self.open.lock().unwrap().remove(tab_id);
        if let Some(tab) = tab {
            tab.end();
        }
    }

    /// The tabs of one window, because it is closing. Another window may open the same ones again
    /// meanwhile, and those are left alone.
    pub fn close_window(&self, window: &str) {
        self.close_where(|tab| tab.window == window);
    }

    /// For good: Armstrong is closing.
    pub fn close_all(&self) {
        *self.over.write().unwrap() = true;
        self.close_where(|_| true);
    }

    fn close_where(&self, which: impl Fn(&Tab) -> bool) {
        let ended: Vec<Arc<Tab>> = self.open.lock().unwrap().extract_if(|_, t| which(t)).map(|(_, t)| t).collect();
        thread::scope(|s| {
            for tab in &ended {
                s.spawn(|| tab.end());
            }
        });
    }

    /// The open tabs of one window, or of all.
    pub fn ids(&self, window: Option<&str>) -> Vec<String> {
        self.open.lock().unwrap().iter().filter(|(_, t)| window.is_none_or(|w| t.window == w)).map(|(id, _)| id.clone()).collect()
    }

    /// The shell of each open tab, by process number.
    pub fn shells(&self) -> HashMap<u32, String> {
        self.open.lock().unwrap().iter().map(|(id, t)| (t.pid, id.clone())).collect()
    }
}
