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

    /// Whether the program that had this number at `time` still runs. Numbers are used again, so a
    /// program that began later is somebody else. `time` is in milliseconds, or 0 when it is not known.
    pub fn still_runs(&self, pid: u32, time: u64) -> bool {
        self.0.process(Pid::from_u32(pid)).is_some_and(|p| ran_at(&p.name().to_string_lossy(), p.start_time(), time))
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
        let began = self.0.process(Pid::from_u32(shell)).map_or(0, |p| p.start_time());
        // Windows gives every program a console host. That is not something you started. And a program older
        // than the shell was started by somebody else, who had this number before.
        !self.0.processes().values().any(|p| {
            p.parent() == Some(Pid::from_u32(shell))
                && !p.name().eq_ignore_ascii_case("conhost.exe")
                && (p.start_time() == 0 || p.start_time() >= began)
        })
    }

    fn kill(&self, pid: u32) {
        if let Some(p) = self.0.process(Pid::from_u32(pid)) {
            p.kill();
        }
    }
}

/// Whether a program with this name, that `began` at this second, can be the one that ran at `time`.
fn ran_at(name: &str, began: u64, time: u64) -> bool {
    if began == 0 {
        // Not told, because it belongs to the system or to an administrator. Then its name has to do.
        return ["claude", "node"].iter().any(|n| name.to_lowercase().starts_with(n));
    }
    time == 0 || began * 1000 <= time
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

/// End these programs without asking, and wait until they are gone.
pub fn end_now(pids: &[u32]) {
    let now = Procs::only(pids);
    pids.iter().for_each(|&p| now.kill(p));
    wait_gone(pids, Duration::from_secs(2));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::SystemTime;

    #[test]
    fn a_number_used_again_is_somebody_else() {
        let me = std::process::id();
        let now = SystemTime::UNIX_EPOCH.elapsed().unwrap().as_millis() as u64;
        let procs = Procs::only(&[me]);
        assert!(procs.still_runs(me, now) && procs.still_runs(me, 0));
        assert!(!procs.still_runs(me, now - 3_600_000));
    }

    #[test]
    fn a_part_of_windows_is_not_claude() {
        // It does not say when it began.
        assert!(!ran_at("svchost.exe", 0, 5_000) && !ran_at("System", 0, 0));
        assert!(ran_at("claude.exe", 0, 5_000) && ran_at("Node.exe", 0, 0));
        // Anything that does say goes by that.
        assert!(ran_at("claude.exe", 5, 5_000) && ran_at("claude.exe", 6, 0) && !ran_at("claude.exe", 6, 5_000));
    }
}
