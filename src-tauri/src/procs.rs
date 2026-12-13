//! Which program started which, so a Claude can be matched to the tab it runs in.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

pub struct Procs(System);

impl Procs {
    /// All running programs, as of now.
    pub fn now() -> Self {
        let mut sys = System::new();
        sys.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
        Self(sys)
    }

    /// Only these programs. Cheap enough to ask twice a second.
    pub fn only(pids: &[u32]) -> Self {
        let mut sys = System::new();
        let pids: Vec<Pid> = pids.iter().map(|&p| Pid::from_u32(p)).collect();
        sys.refresh_processes_specifics(
            ProcessesToUpdate::Some(&pids),
            true,
            ProcessRefreshKind::nothing(),
        );
        Self(sys)
    }

    pub fn alive(&self, pid: u32) -> bool {
        self.0.process(Pid::from_u32(pid)).is_some()
    }

    fn parent(&self, pid: u32) -> Option<u32> {
        let child = self.0.process(Pid::from_u32(pid))?;
        let parent = self.0.process(child.parent()?)?;
        // Windows reuses numbers: a parent younger than its child is somebody else.
        (parent.start_time() <= child.start_time()).then(|| parent.pid().as_u32())
    }

    /// The first of `roots` found going up from `pid`.
    pub fn root_of<'a, T>(&self, pid: u32, roots: &'a HashMap<u32, T>) -> Option<&'a T> {
        let mut seen = HashSet::new();
        let mut at = pid;
        while seen.insert(at) {
            if let Some(found) = roots.get(&at) {
                return Some(found);
            }
            at = self.parent(at)?;
        }
        None
    }

    /// `pid` and everything started below it.
    pub fn family(&self, pid: u32) -> Vec<u32> {
        let root = HashMap::from([(pid, ())]);
        self.0
            .processes()
            .keys()
            .map(|p| p.as_u32())
            .filter(|&p| self.root_of(p, &root).is_some())
            .collect()
    }

    /// Nothing is running in this shell: it shows its prompt.
    pub fn idle(&self, shell: u32) -> bool {
        // Windows gives every program a console host. That is not something you started.
        !self.0.processes().values().any(|p| {
            p.parent() == Some(Pid::from_u32(shell)) && !p.name().eq_ignore_ascii_case("conhost.exe")
        })
    }

    fn kill(&self, pid: u32) {
        if let Some(p) = self.0.process(Pid::from_u32(pid)) {
            p.kill();
        }
    }
}

/// Wait until these programs are gone, and end the ones still there when time is up.
pub fn wait_gone(pids: &[u32], limit: Duration) {
    let start = Instant::now();
    loop {
        let now = Procs::only(pids);
        let left: Vec<u32> = pids.iter().copied().filter(|&p| now.alive(p)).collect();
        if left.is_empty() {
            return;
        }
        if start.elapsed() > limit {
            left.iter().for_each(|&p| now.kill(p));
            return;
        }
        std::thread::sleep(Duration::from_millis(40));
    }
}
