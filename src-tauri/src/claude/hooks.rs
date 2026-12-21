//! Claude tells what it is doing while it does it. It can call a web address at every step, so here is
//! one, on this computer only, with a secret in it. Each tab has its own, and what comes in goes to the
//! screen of that tab. A question waits for your answer, unless you give it in Claude's own terminal.

use super::talk;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

/// Not the two about compacting: Claude prints a line about those. A helper that stops may be the side chat (/btw).
const EVENTS: [&str; 12] = [
    "UserPromptSubmit",
    "MessageDisplay",
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "PermissionRequest",
    "Stop",
    "StopFailure",
    "Interrupt",
    "PostModelSwitch",
    "SessionEnd",
    "SubagentStop",
];

/// How long a question may wait, in seconds. After that it can still be answered in Claude's terminal.
const PATIENCE: u32 = 7 * 24 * 3600;
const MOST_BYTES: usize = 256 << 20;

type Tell = Arc<dyn Fn(Value) + Send + Sync>;

#[derive(Default)]
struct Inside {
    /// Where the news of each tab goes.
    tabs: Mutex<HashMap<String, Tell>>,
    /// Questions without an answer yet.
    asks: Mutex<HashMap<u32, Sender<Value>>>,
    count: AtomicU32,
}

pub struct Hooks {
    /// Nothing when no port could be opened. Then the screen follows Claude's files and its terminal.
    address: Option<String>,
    inside: Arc<Inside>,
}

impl Hooks {
    pub fn open() -> Self {
        let inside = Arc::new(Inside::default());
        let secret = uuid::Uuid::new_v4().simple().to_string();
        let address = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).ok().and_then(|listener| {
            let port = listener.local_addr().ok()?.port();
            let address = format!("http://127.0.0.1:{port}/{secret}");
            let inside = inside.clone();
            thread::spawn(move || {
                for stream in listener.incoming().flatten() {
                    let (inside, secret) = (inside.clone(), secret.clone());
                    thread::spawn(move || drop(inside.serve(stream, &secret)));
                }
            });
            Some(address)
        });
        Self { address, inside }
    }

    /// What Claude has to be told, as a part of its settings for one session.
    pub fn settings(&self, tab: &str) -> Option<Value> {
        let address = self.address.as_ref()?;
        let one = json!([{ "hooks": [{ "type": "http", "url": format!("{address}/{tab}"), "timeout": PATIENCE }] }]);
        Some(EVENTS.iter().map(|e| (e.to_string(), one.clone())).collect::<Map<_, _>>().into())
    }

    /// From now on, the news of this tab goes there.
    pub fn listen(&self, tab: &str, tell: impl Fn(Value) + Send + Sync + 'static) {
        self.inside.tabs.lock().unwrap().insert(tab.into(), Arc::new(tell));
    }

    pub fn forget(&self, tab: &str) {
        self.inside.tabs.lock().unwrap().remove(tab);
    }

    /// Yes to a question, with what the tool is given now.
    pub fn allow(&self, ask: u32, input: &Value) {
        if let Some(waiting) = self.inside.asks.lock().unwrap().remove(&ask) {
            let _ = waiting.send(talk::yes(input));
        }
    }

    /// It was answered in Claude's terminal. After a yes there, Claude does not hang up by itself.
    pub fn let_go(&self, ask: u32) {
        if let Some(waiting) = self.inside.asks.lock().unwrap().remove(&ask) {
            let _ = waiting.send(Value::Null);
        }
    }
}

impl Inside {
    fn serve(&self, stream: TcpStream, secret: &str) -> io::Result<()> {
        stream.set_read_timeout(Some(Duration::from_secs(20)))?;
        stream.set_nodelay(true)?;
        let Some((path, body)) = read_request(&mut BufReader::new(&stream))? else { return respond(&stream, 400, "") };
        let tell = path
            .strip_prefix('/')
            .and_then(|p| p.split_once('/'))
            .filter(|(given, _)| *given == secret)
            .and_then(|(_, tab)| self.tabs.lock().unwrap().get(tab).cloned());
        let Some(tell) = tell else { return respond(&stream, 404, "") };
        let event: Value = serde_json::from_slice(&body).unwrap_or_default();
        let Some(mut news) = talk::heard(&event) else { return respond(&stream, 200, "") };
        if news["what"] != "ask" {
            tell(news);
            // Claude waits for this before it goes on.
            return respond(&stream, 200, "");
        }

        let ask = self.count.fetch_add(1, Ordering::Relaxed) + 1;
        let (send, answer) = channel();
        self.asks.lock().unwrap().insert(ask, send);
        news["ask"] = ask.into();
        tell(news);
        loop {
            match answer.recv_timeout(Duration::from_millis(150)) {
                Ok(Value::Null) => break respond(&stream, 200, ""),
                Ok(reply) => break respond(&stream, 200, &reply.to_string()),
                Err(RecvTimeoutError::Timeout) if still_there(&stream) => {}
                _ => {
                    self.asks.lock().unwrap().remove(&ask);
                    tell(json!({ "what": "asked", "ask": ask }));
                    break Ok(());
                }
            }
        }
    }
}

/// Claude hangs up when you say no in its terminal, or when it is closed.
fn still_there(stream: &TcpStream) -> bool {
    let _ = stream.set_nonblocking(true);
    let there = match stream.peek(&mut [0]) {
        Ok(n) => n > 0,
        Err(e) => e.kind() == io::ErrorKind::WouldBlock,
    };
    let _ = stream.set_nonblocking(false);
    there
}

/// The path and the text of one request. Nothing when it makes no sense.
fn read_request(from: &mut impl BufRead) -> io::Result<Option<(String, Vec<u8>)>> {
    let mut line = || -> io::Result<String> {
        let mut text = String::new();
        from.by_ref().take(64 * 1024).read_line(&mut text)?;
        Ok(text.trim_end().into())
    };
    let first = line()?;
    let mut words = first.split(' ');
    let (Some("POST"), Some(path)) = (words.next(), words.next()) else { return Ok(None) };
    let path = path.to_string();
    let (mut length, mut pieces) = (0, false);
    loop {
        let header = line()?;
        if header.is_empty() {
            break;
        }
        let (name, value) = header.split_once(':').unwrap_or_default();
        match name.to_ascii_lowercase().as_str() {
            "content-length" => length = value.trim().parse().unwrap_or(0),
            "transfer-encoding" => pieces = value.to_ascii_lowercase().contains("chunked"),
            _ => {}
        }
    }
    let mut body = Vec::new();
    while pieces {
        let size = line_of(from)?;
        let size = usize::from_str_radix(size.split(';').next().unwrap_or_default().trim(), 16).unwrap_or(0);
        if size == 0 || body.len() + size > MOST_BYTES {
            return Ok((size == 0).then_some((path, body)));
        }
        from.by_ref().take(size as u64).read_to_end(&mut body)?;
        line_of(from)?;
    }
    if length > MOST_BYTES {
        return Ok(None);
    }
    from.by_ref().take(length as u64).read_to_end(&mut body)?;
    Ok((body.len() == length).then_some((path, body)))
}

fn line_of(from: &mut impl BufRead) -> io::Result<String> {
    let mut text = String::new();
    from.by_ref().take(64 * 1024).read_line(&mut text)?;
    Ok(text.trim_end().into())
}

fn respond(mut stream: &TcpStream, code: u16, body: &str) -> io::Result<()> {
    let word = if code == 200 { "OK" } else { "No" };
    write!(stream, "HTTP/1.1 {code} {word}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())?;
    stream.flush()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::Receiver;

    fn started() -> (Hooks, String, Receiver<Value>) {
        let hooks = Hooks::open();
        let (send, news) = channel();
        hooks.listen("tab", move |v| drop(send.send(v)));
        let url = hooks.settings("tab").unwrap()["Stop"][0]["hooks"][0]["url"].as_str().unwrap().to_string();
        (hooks, url, news)
    }

    fn post(url: &str, body: &str, pieces: bool) -> TcpStream {
        let (host, path) = url.strip_prefix("http://").unwrap().split_once('/').unwrap();
        let mut stream = TcpStream::connect(host).unwrap();
        let (head, body) = if pieces {
            let (a, b) = body.split_at(body.len() / 2);
            ("Transfer-Encoding: chunked".to_string(), format!("{:x}\r\n{a}\r\n{:x}\r\n{b}\r\n0\r\n\r\n", a.len(), b.len()))
        } else {
            (format!("Content-Length: {}", body.len()), body.to_string())
        };
        write!(stream, "POST /{path} HTTP/1.1\r\nHost: x\r\n{head}\r\n\r\n{body}").unwrap();
        stream
    }

    fn all(mut stream: TcpStream) -> String {
        let mut text = String::new();
        stream.read_to_string(&mut text).unwrap();
        text
    }

    const SOON: Duration = Duration::from_secs(5);

    #[test]
    fn passes_news_on_and_answers_at_once() {
        let (_hooks, url, news) = started();
        for pieces in [false, true] {
            let said = json!({ "hook_event_name": "MessageDisplay", "message_id": "m", "index": 0, "delta": "Hällo\n", "session_id": "s" });
            assert!(all(post(&url, &said.to_string(), pieces)).starts_with("HTTP/1.1 200"));
            let heard = news.recv_timeout(SOON).unwrap();
            assert_eq!((heard["what"].as_str(), heard["text"].as_str(), heard["session"].as_str()), (Some("say"), Some("Hällo\n"), Some("s")));
        }
    }

    #[test]
    fn nobody_gets_in_without_the_secret() {
        let (_hooks, url, news) = started();
        let (start, _) = url.rsplit_once('/').unwrap();
        let (start, _) = start.rsplit_once('/').unwrap();
        let said = json!({ "hook_event_name": "Stop" }).to_string();
        assert!(all(post(&format!("{start}/guess/tab"), &said, false)).starts_with("HTTP/1.1 404"));
        assert!(all(post(&format!("{url}x"), &said, false)).starts_with("HTTP/1.1 404"));
        assert!(news.recv_timeout(Duration::from_millis(100)).is_err());
    }

    #[test]
    fn a_question_waits_for_your_answer() {
        let (hooks, url, news) = started();
        let ask = json!({ "hook_event_name": "PermissionRequest", "tool_name": "Bash", "tool_input": { "command": "npm test" } }).to_string();
        let waiting = post(&url, &ask, false);
        let heard = news.recv_timeout(SOON).unwrap();
        assert_eq!((heard["what"].as_str(), heard["step"]["target"].as_str()), (Some("ask"), Some("npm test")));
        thread::sleep(Duration::from_millis(400));
        hooks.allow(heard["ask"].as_u64().unwrap() as u32, &Value::Null);
        assert!(all(waiting).ends_with(r#"{"hookSpecificOutput":{"decision":{"behavior":"allow"},"hookEventName":"PermissionRequest"}}"#));

        let waiting = post(&url, &ask, false);
        hooks.let_go(news.recv_timeout(SOON).unwrap()["ask"].as_u64().unwrap() as u32);
        assert!(all(waiting).ends_with("\r\n\r\n"), "no word from here decides it");
    }

    #[test]
    fn a_question_answered_in_the_terminal_goes_away() {
        let (_hooks, url, news) = started();
        let ask = json!({ "hook_event_name": "PermissionRequest", "tool_name": "Bash", "tool_input": {} }).to_string();
        let waiting = post(&url, &ask, false);
        let heard = news.recv_timeout(SOON).unwrap();
        drop(waiting);
        let gone = news.recv_timeout(SOON).unwrap();
        assert_eq!((gone["what"].as_str(), &gone["ask"]), (Some("asked"), &heard["ask"]));
    }
}
