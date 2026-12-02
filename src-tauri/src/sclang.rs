use std::io::{self, PipeReader, Read, Write};
use std::net::{TcpListener, UdpSocket};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::hub::{Hub, Status};
use crate::rpc::{self, Reply, Rpc};

pub const NOT_RUNNING: &str = "sclang non è in esecuzione";

pub const QUARK_MISSING: &str = "il quark TauriIPC non è installato in sclang: esegui npm run quark:install";

const WELCOME: &str = "*** Welcome to SuperCollider";

/// How long the bridge may take to connect after sclang prints its welcome line.
const BRIDGE_GRACE: Duration = Duration::from_secs(1);

/// A running sclang and the threads that serve its stdin, its output and the bridge.
pub struct Sclang {
    child: Arc<Mutex<Child>>,
    stdin: Mutex<Option<Sender<Vec<u8>>>>,
    hub: Arc<Hub>,
    rpc: Arc<Rpc>,
    #[cfg(test)]
    udp_port: u16,
}

impl Sclang {
    /// Starts sclang with the extra class folders in `include_paths` and, if given, the language
    /// configuration file `language_config`. Sends its output, notifications and exit to `hub`.
    pub fn start(
        sclang_path: &Path,
        include_paths: &[&Path],
        language_config: Option<&Path>,
        hub: Arc<Hub>,
    ) -> io::Result<Self> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let tcp_port = listener.local_addr()?.port();
        let udp_port = UdpSocket::bind("0.0.0.0:0")?.local_addr()?.port();
        let token = random_token()?;
        let (output, output_writer) = io::pipe()?;
        let mut command = Command::new(sclang_path);
        command.args(["-i", "tauri", "-u"]).arg(udp_port.to_string());
        for path in include_paths {
            command.arg("--include-path").arg(path);
        }
        if let Some(config) = language_config {
            command.arg("-l").arg(config);
        }
        command
            .env("TAURI_IPC_PORT", tcp_port.to_string())
            .env("TAURI_IPC_TOKEN", &token)
            .stdin(Stdio::piped())
            .stdout(output_writer.try_clone()?)
            .stderr(output_writer);
        let mut child = command.spawn()?;
        // The Command holds copies of the pipe writer: a copy kept open would stop the output
        // reader from ever seeing EOF.
        drop(command);
        let stdin = child.stdin.take().expect("stdin is piped");
        let child = Arc::new(Mutex::new(child));
        let (stdin_tx, stdin_rx) = mpsc::channel();
        let rpc = Arc::new(Rpc::new(token));

        spawn("sclang-stdin", move || write_stdin(stdin, stdin_rx))?;
        let (output_hub, output_rpc) = (hub.clone(), rpc.clone());
        spawn("sclang-output", move || read_output(output, &output_hub, &output_rpc))?;
        let (bridge_hub, bridge_rpc) = (hub.clone(), rpc.clone());
        spawn("sclang-bridge", move || serve_bridge(listener, &bridge_hub, &bridge_rpc))?;
        let (wait_child, wait_hub) = (child.clone(), hub.clone());
        spawn("sclang-wait", move || wait_exit(&wait_child, &wait_hub))?;

        Ok(Self {
            child,
            stdin: Mutex::new(Some(stdin_tx)),
            hub,
            rpc,
            #[cfg(test)]
            udp_port,
        })
    }

    /// UDP port requested with `-u`.
    #[cfg(test)]
    pub fn udp_port(&self) -> u16 {
        self.udp_port
    }

    #[cfg(test)]
    pub fn pid(&self) -> u32 {
        lock(&self.child).id()
    }

    #[cfg(test)]
    pub fn rpc_client(&self) -> &Rpc {
        &self.rpc
    }

    /// Calls a method of the bridge and waits up to `timeout` for its result.
    pub fn rpc(&self, method: &str, params: Option<Value>, timeout: Duration) -> Reply {
        let reply = self.rpc.request(method, params, timeout);
        if matches!(&reply, Err(e) if e.code == rpc::COMPILE_ERROR) {
            // sclang keeps the parser's message in its stdout buffer until stdin gets a lone 0x1b.
            let _ = self.send(vec![0x1b]);
        }
        reply
    }

    /// Sends `method` to the bridge without waiting: a notification gets no response.
    pub fn notify(&self, method: &str, params: Value) -> Result<(), rpc::RpcError> {
        self.rpc.notify(method, params)
    }

    /// Evaluates `code` and prints `-> result`, like Cmd+Enter in SC IDE.
    pub fn eval(&self, code: &str) -> Result<(), String> {
        let mut bytes = strip_controls(code).into_bytes();
        bytes.push(0x0c);
        self.send(bytes)
    }

    /// Runs `thisProcess.stop`, like Cmd+. in SC IDE.
    pub fn stop_main(&self) -> Result<(), String> {
        self.send(b"thisProcess.stop\x1b".to_vec())
    }

    /// Sends `0.exit`, closes stdin, and kills sclang if it is still running after `timeout`.
    /// Later calls do nothing.
    pub fn shutdown(&self, timeout: Duration) {
        let Some(stdin) = lock(&self.stdin).take() else {
            return;
        };
        let _ = stdin.send(b"0.exit\x1b".to_vec());
        drop(stdin);
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            if !matches!(lock(&self.child).try_wait(), Ok(None)) {
                return;
            }
            thread::sleep(Duration::from_millis(10));
        }
        let mut child = lock(&self.child);
        let _ = child.kill();
        let _ = child.wait();
    }

    fn send(&self, bytes: Vec<u8>) -> Result<(), String> {
        if self.hub.status().is_final() {
            return Err(NOT_RUNNING.into());
        }
        let stdin = lock(&self.stdin);
        let sender = stdin.as_ref().ok_or(NOT_RUNNING)?;
        sender.send(bytes).map_err(|_| NOT_RUNNING.into())
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn spawn(name: &str, body: impl FnOnce() + Send + 'static) -> io::Result<()> {
    thread::Builder::new().name(name.into()).spawn(body).map(drop)
}

fn random_token() -> io::Result<String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|e| io::Error::other(e.to_string()))?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// `code` without 0x0c, 0x1b and 0x18, which sclang reads as commands anywhere on stdin.
fn strip_controls(code: &str) -> String {
    code.chars()
        .filter(|c| !matches!(c, '\x0c' | '\x1b' | '\x18'))
        .collect()
}

fn write_stdin(mut stdin: ChildStdin, bytes: Receiver<Vec<u8>>) {
    for chunk in bytes {
        if stdin.write_all(&chunk).and_then(|()| stdin.flush()).is_err() {
            return;
        }
    }
}

fn read_output(mut output: PipeReader, hub: &Arc<Hub>, rpc: &Arc<Rpc>) {
    let mut decoder = Utf8Decoder::default();
    let mut welcome = WelcomeWatch::default();
    let mut buffer = [0; 8192];
    loop {
        match output.read(&mut buffer) {
            Ok(0) => break,
            Ok(n) => {
                let text = decoder.decode(&buffer[..n]);
                if !text.is_empty() {
                    if welcome.feed(&text) {
                        check_bridge(hub.clone(), rpc.clone());
                    }
                    hub.post(&text);
                }
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(_) => break,
        }
    }
    let rest = decoder.finish();
    if !rest.is_empty() {
        hub.post(&rest);
    }
}

/// Sets the status to failed if the bridge is still unconnected shortly after sclang's welcome
/// line: sclang prints it after `StartUp`, where the TauriIPC quark connects.
fn check_bridge(hub: Arc<Hub>, rpc: Arc<Rpc>) {
    let _ = spawn("sclang-bridge-check", move || {
        thread::sleep(BRIDGE_GRACE);
        if !rpc.connected() && hub.status() == Status::Starting {
            hub.set_status(Status::Failed {
                message: QUARK_MISSING.into(),
            });
        }
    });
}

fn serve_bridge(listener: TcpListener, hub: &Hub, rpc: &Rpc) {
    for stream in listener.incoming() {
        let Ok(stream) = stream else { continue };
        rpc.serve(stream, |method, params| hub.notify(method, params));
        hub.set_status(Status::Starting);
    }
}

fn wait_exit(child: &Mutex<Child>, hub: &Hub) {
    loop {
        thread::sleep(Duration::from_millis(100));
        let exit = lock(child).try_wait();
        match exit {
            Ok(None) => {}
            Ok(Some(status)) => return hub.set_status(Status::Exited { code: status.code() }),
            Err(_) => return hub.set_status(Status::Exited { code: None }),
        }
    }
}

/// Finds sclang's welcome line in output that arrives in chunks.
#[derive(Default)]
struct WelcomeWatch {
    tail: String,
    seen: bool,
}

impl WelcomeWatch {
    /// True for the chunk that completes the first welcome line.
    fn feed(&mut self, text: &str) -> bool {
        if self.seen {
            return false;
        }
        self.tail.push_str(text);
        if self.tail.contains(WELCOME) {
            self.seen = true;
            self.tail = String::new();
            return true;
        }
        let cut = self.tail.ceil_char_boundary(self.tail.len().saturating_sub(WELCOME.len()));
        self.tail.drain(..cut);
        false
    }
}

/// UTF-8 decoder for text that arrives in chunks: it keeps the bytes of a character split
/// between two chunks, and replaces invalid bytes with U+FFFD.
#[derive(Default)]
struct Utf8Decoder {
    pending: Vec<u8>,
}

impl Utf8Decoder {
    fn decode(&mut self, chunk: &[u8]) -> String {
        self.pending.extend_from_slice(chunk);
        let mut text = String::new();
        let mut rest = self.pending.as_slice();
        loop {
            match std::str::from_utf8(rest) {
                Ok(valid) => {
                    text.push_str(valid);
                    rest = &[];
                    break;
                }
                Err(error) => {
                    let (valid, after) = rest.split_at(error.valid_up_to());
                    text.push_str(std::str::from_utf8(valid).expect("valid up to the error"));
                    match error.error_len() {
                        Some(len) => {
                            text.push(char::REPLACEMENT_CHARACTER);
                            rest = &after[len..];
                        }
                        None => {
                            rest = after;
                            break;
                        }
                    }
                }
            }
        }
        let pending = rest.to_vec();
        self.pending = pending;
        text
    }

    fn finish(self) -> String {
        String::from_utf8_lossy(&self.pending).into_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::DEFAULT_SCLANG;
    use crate::hub::SclangEvent;

    #[test]
    fn control_bytes_are_removed() {
        assert_eq!(strip_controls("1\x0c+\x1b2\x18;é"), "1+2;é");
    }

    #[test]
    fn utf8_char_split_between_chunks_comes_out_whole() {
        let bytes = "aé".as_bytes();
        let mut decoder = Utf8Decoder::default();
        assert_eq!(decoder.decode(&bytes[..2]), "a");
        assert_eq!(decoder.decode(&bytes[2..]), "é");
        assert_eq!(decoder.finish(), "");
    }

    #[test]
    fn welcome_split_between_chunks_is_found_once() {
        let mut watch = WelcomeWatch::default();
        assert!(!watch.feed("compile done\n*** Wel"));
        assert!(watch.feed("come to SuperCollider 3.14.1. ***\n"));
        assert!(!watch.feed("*** Welcome to SuperCollider 3.14.1. ***\n"));
        let mut watch = WelcomeWatch::default();
        assert!(!watch.feed(&"é".repeat(100)));
        assert!(watch.tail.len() <= WELCOME.len() + 1);
    }

    #[test]
    fn invalid_utf8_becomes_a_replacement_char() {
        let mut decoder = Utf8Decoder::default();
        assert_eq!(decoder.decode(b"a\xffb"), "a\u{fffd}b");
    }

    struct Events {
        rx: Receiver<SclangEvent>,
        post: String,
    }

    impl Events {
        fn next(&mut self, deadline: Instant) -> SclangEvent {
            let timeout = deadline.saturating_duration_since(Instant::now());
            let event = self.rx.recv_timeout(timeout).expect("event before the deadline");
            if let SclangEvent::Post { text } = &event {
                self.post.push_str(text);
            }
            event
        }

        fn notification(&mut self, name: &str, timeout: Duration) -> Value {
            let deadline = Instant::now() + timeout;
            loop {
                if let SclangEvent::Notification { method, params } = self.next(deadline) {
                    if method == name {
                        return params;
                    }
                }
            }
        }

        fn post_containing(&mut self, text: &str, timeout: Duration) {
            let deadline = Instant::now() + timeout;
            while !self.post.contains(text) {
                self.next(deadline);
            }
        }

        fn exit_status(&mut self, timeout: Duration) -> Status {
            let deadline = Instant::now() + timeout;
            loop {
                if let SclangEvent::Status { status } = self.next(deadline) {
                    if status.is_final() {
                        return status;
                    }
                }
            }
        }
    }

    /// Runs the real sclang, from `SCLANG` or the macOS default path: `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn real_sclang() {
        let path = std::env::var("SCLANG").unwrap_or_else(|_| DEFAULT_SCLANG.to_owned());
        let hub = Arc::new(Hub::default());
        let (tx, rx) = mpsc::channel();
        hub.attach(Box::new(move |event| {
            let _ = tx.send(event);
        }));
        let mut events = Events {
            rx,
            post: String::new(),
        };
        let sclang = Sclang::start(Path::new(&path), &[], None, hub).expect("start sclang");

        let ready = events.notification("ready", Duration::from_secs(60));
        let lang_port = ready["langPort"].as_u64().expect("langPort");
        let udp_port = u64::from(sclang.udp_port());
        assert!((udp_port..=udp_port + 9).contains(&lang_port), "langPort {lang_port}, requested {udp_port}");

        sclang.eval("1 + 2").unwrap();
        let result = events.notification("evalResult", Duration::from_secs(10));
        assert_eq!(result["ref"]["value"], 3, "{result}");
        events.post_containing("-> 3", Duration::from_secs(10));

        sclang.eval("[1, 2]").unwrap();
        let result = events.notification("evalResult", Duration::from_secs(10));
        assert_eq!(result["code"], "[1, 2]", "{result}");
        assert!(result["ref"].get("handle").is_none(), "{result}");

        let started = Instant::now();
        sclang.shutdown(Duration::from_secs(2));
        let elapsed = started.elapsed();
        assert_eq!(events.exit_status(Duration::from_secs(1)), Status::Exited { code: Some(0) });
        assert!(elapsed < Duration::from_secs(2), "shutdown took {elapsed:?}");
        assert_eq!(sclang.eval("1"), Err(NOT_RUNNING.to_owned()));
    }
}
