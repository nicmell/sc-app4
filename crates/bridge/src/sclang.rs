//! The sclang of a bridge: one process of sclang, and the life of sclang, which starts and stops the processes.
//! `docs/bridge.md` describes the life of sclang.

use std::io::{self, Write};
use std::net::UdpSocket;
use std::os::fd::OwnedFd;
use std::os::unix::net::UnixStream;
use std::os::unix::process::ExitStatusExt;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::Duration;

use axum::body::Bytes;
use tokio::sync::{broadcast, mpsc, watch};
use tokio::task::JoinHandle;
use tokio::time::{Instant, sleep, sleep_until};

use crate::bridge::{Event, stopped};
use crate::lsp;
use crate::stdio::{Output, StdinWriter, Stream};

/// How long sclang runs after its last client goes.
const GRACE: Duration = if cfg!(test) { Duration::from_secs(1) } else { Duration::from_secs(5) };

/// How long sclang gets to quit its servers and exit, once its stdin closes, before the kill.
const KILL_AFTER: Duration = if cfg!(test) { Duration::from_secs(1) } else { Duration::from_secs(5) };

/// The time between two checks for the exit of sclang.
const POLL: Duration = Duration::from_millis(50);

/// The most time that the readers get, after the exit of sclang, to reach the end of its output.
const OUTPUT_END: Duration = Duration::from_secs(1);

/// A running sclang: its process, the writer of its stdin, and its output.
pub struct Process {
    child: Child,
    stdin: StdinWriter,
    /// The ends of the host of the sockets of the stdout and the stderr of sclang, until `read_output`.
    output: Option<(UnixStream, UnixStream)>,
    /// The threads that read the output into the ring, from `read_output`.
    readers: Vec<thread::JoinHandle<()>>,
}

/// Starts `path -i rpc -u port`, with `SCLANG_RPC_PORT` set to `port`. Its stdout and its stderr are sockets, which
/// `read_output` reads. `on_stdin_error` gets the error of each write to the stdin of sclang that fails. Fails when
/// `port` is busy: sclang would then take the next free port, and the bridge would talk to whatever listens on `port`.
pub fn start(path: &str, port: u16, on_stdin_error: impl Fn(io::Error) + Send + 'static) -> Result<Process, String> {
    #[cfg(test)]
    let _spawning = tests::spawning();
    if UdpSocket::bind(("0.0.0.0", port)).is_err() {
        return Err(format!("UDP port {port} is busy: another sclang may be listening there"));
    }
    let cannot = |e: io::Error| format!("cannot make the output of sclang: {e}");
    let (stdout, sclang_stdout) = output_socket().map_err(cannot)?;
    let (stderr, sclang_stderr) = output_socket().map_err(cannot)?;
    let mut child = Command::new(path)
        .args(["-i", "rpc", "-u", &port.to_string()])
        .env("SCLANG_RPC_PORT", port.to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::from(OwnedFd::from(sclang_stdout)))
        .stderr(Stdio::from(OwnedFd::from(sclang_stderr)))
        .spawn()
        .map_err(|e| format!("cannot run {path}: {e}"))?;
    let stdin = StdinWriter::spawn(child.stdin.take().expect("stdin is piped"), on_stdin_error);
    Ok(Process { child, stdin, output: Some((stdout, stderr)), readers: Vec::new() })
}

/// Two connected Unix sockets: the end of the host, and the end of sclang, with SO_NOSIGPIPE.
fn output_socket() -> io::Result<(UnixStream, UnixStream)> {
    let (host, sclang) = UnixStream::pair()?;
    // "The stdio of sclang" in `docs/bridge.md` says why a socket with SO_NOSIGPIPE, and not a pipe.
    socket2::SockRef::from(&sclang).set_nosigpipe(true)?;
    Ok((host, sclang))
}

impl Process {
    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    pub fn stdin(&self) -> StdinWriter {
        self.stdin.clone()
    }

    /// The status of sclang, once it exited.
    pub fn try_wait(&mut self) -> io::Result<Option<ExitStatus>> {
        self.child.try_wait()
    }

    /// Reads the stdout and the stderr of sclang into `output`, from now on, and copies them to the stdout and the
    /// stderr of the host with `echo`. What sclang wrote before waits in the sockets.
    pub fn read_output(&mut self, output: &Arc<Output>, echo: bool) {
        let Some((stdout, stderr)) = self.output.take() else { return };
        let (echo_out, echo_err): (Box<dyn Write + Send>, Box<dyn Write + Send>) =
            if echo { (Box::new(io::stdout()), Box::new(io::stderr())) } else { (Box::new(io::sink()), Box::new(io::sink())) };
        self.readers = vec![output.read(Stream::Out, stdout, echo_out), output.read(Stream::Err, stderr, echo_err)];
    }

    /// Closes the stdin of sclang, which then quits its servers and exits; kills it if it still runs after `grace`. A
    /// kill alone would leave scsynth running. Returns the status of sclang, and whether the kill ended it.
    pub async fn stop(&mut self, grace: Duration) -> io::Result<(ExitStatus, bool)> {
        self.stdin.close();
        let deadline = Instant::now() + grace;
        loop {
            if let Some(status) = self.child.try_wait()? {
                return Ok((status, false));
            }
            if Instant::now() >= deadline {
                self.child.kill()?;
                return Ok((self.child.wait()?, true));
            }
            sleep(POLL).await;
        }
    }

    /// Waits until the readers reach the end of the output, for at most `timeout`. A child of sclang that keeps the
    /// output open holds them.
    pub async fn output_ended(&self, timeout: Duration) {
        let deadline = Instant::now() + timeout;
        while !self.readers.iter().all(thread::JoinHandle::is_finished) && Instant::now() < deadline {
            sleep(Duration::from_millis(10)).await;
        }
    }
}

/// Why sclang ended: its exit code or its signal, or the kill after `KILL_AFTER`.
fn reason(status: ExitStatus, killed: bool) -> String {
    match (killed, status.code(), status.signal()) {
        (true, ..) => format!("killed {KILL_AFTER:?} after the close of its stdin"),
        (false, Some(code), _) => format!("exited with code {code}"),
        (false, None, Some(signal)) => format!("ended by signal {signal}"),
        (false, None, None) => status.to_string(),
    }
}

/// The state of the sclang of a bridge, which its clients follow.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    /// No sclang runs. The reason why the last one stopped, or could not start, if one did.
    Stopped(Option<String>),
    /// sclang runs, with its pid.
    Running(u32),
    /// sclang runs, with its pid, and stops.
    Stopping(u32),
}

/// How the bridge starts sclang.
pub struct Launch {
    pub path: String,
    /// The UDP port of sclang, its `-u`.
    pub port: u16,
    /// Whether the output of sclang also goes to the stdout and the stderr of the host.
    pub echo: bool,
}

/// What the bridge asks of the task of the life of sclang.
enum Order {
    Start,
    Stop,
}

/// The sclang of a bridge. A client starts it, and it stops after the grace that follows the last client, at a `/stop`,
/// or when the bridge stops.
pub struct Sclang {
    orders: mpsc::UnboundedSender<Order>,
    state: watch::Receiver<State>,
    /// Each change of the state, in order.
    changes: broadcast::Sender<State>,
    /// The writer of the stdin of the sclang that runs.
    stdin: Arc<Mutex<Option<StdinWriter>>>,
    output: Arc<Output>,
    on_event: Arc<dyn Fn(Event) + Send + Sync>,
}

impl Sclang {
    /// Starts the task of the life of sclang, which runs until the bridge stops, and then stops sclang. `connected`
    /// tells whether a client is connected. Returns the sclang and its task.
    pub fn spawn(
        launch: Launch,
        output: Arc<Output>,
        on_event: Arc<dyn Fn(Event) + Send + Sync>,
        connected: watch::Receiver<bool>,
        stopping: watch::Receiver<bool>,
        lsp: Option<Arc<lsp::Channel>>,
    ) -> (Arc<Sclang>, JoinHandle<()>) {
        let (orders, received) = mpsc::unbounded_channel();
        let (state, watched) = watch::channel(State::Stopped(None));
        let changes = broadcast::Sender::new(CHANGES);
        let stdin = Arc::new(Mutex::new(None));
        let life = Life {
            launch,
            output: output.clone(),
            on_event: on_event.clone(),
            state,
            changes: changes.clone(),
            stdin: stdin.clone(),
            lsp,
        };
        let task = tokio::spawn(life.run(received, connected, stopping));
        (Arc::new(Sclang { orders, state: watched, changes, stdin, output, on_event }), task)
    }

    /// Starts sclang, unless it runs: then the clients get its pid again. The orders run in turn, so a start during a
    /// stop waits for its end.
    pub fn start(&self) {
        let _ = self.orders.send(Order::Start);
    }

    /// Stops sclang, if it runs.
    pub fn stop(&self) {
        let _ = self.orders.send(Order::Stop);
    }

    /// The state of sclang now.
    pub fn state(&self) -> State {
        self.state.borrow().clone()
    }

    /// A receiver of each change of the state of sclang, from now on.
    pub fn changes(&self) -> broadcast::Receiver<State> {
        self.changes.subscribe()
    }

    /// Writes `bytes` to the stdin of the sclang that runs. While none runs, they go nowhere, and the ring says so.
    pub fn write_stdin(&self, bytes: Vec<u8>) {
        let stdin = lock(&self.stdin);
        match stdin.as_ref() {
            Some(stdin) => stdin.write(bytes),
            None => note(&self.output, &*self.on_event, Event::StdinDropped),
        }
    }
}

/// The changes of the state that a client can fall behind by, before it gets the state of now.
const CHANGES: usize = 16;

/// The task of the life of sclang, and what it shares with `Sclang`.
struct Life {
    launch: Launch,
    output: Arc<Output>,
    on_event: Arc<dyn Fn(Event) + Send + Sync>,
    state: watch::Sender<State>,
    changes: broadcast::Sender<State>,
    stdin: Arc<Mutex<Option<StdinWriter>>>,
    lsp: Option<Arc<lsp::Channel>>,
}

impl Life {
    async fn run(
        self,
        mut orders: mpsc::UnboundedReceiver<Order>,
        mut connected: watch::Receiver<bool>,
        mut stopping: watch::Receiver<bool>,
    ) {
        let mut process: Option<Process> = None;
        let mut grace: Option<Instant> = None;
        loop {
            tokio::select! {
                order = orders.recv() => match order {
                    Some(Order::Start) => match &process {
                        // The pid goes to the clients again, as the answer to the start.
                        Some(running) => self.set(State::Running(running.pid())),
                        // A start that waited while the bridge began to stop would only delay the stop.
                        None if *stopping.borrow() => {}
                        None => {
                            process = self.launch();
                            grace = (process.is_some() && !*connected.borrow()).then(|| Instant::now() + GRACE);
                        }
                    },
                    Some(Order::Stop) => {
                        if let Some(running) = process.take() {
                            grace = None;
                            self.stop(running).await;
                        }
                    }
                    None => break,
                },
                Ok(()) = connected.changed() => {
                    grace = (process.is_some() && !*connected.borrow_and_update()).then(|| Instant::now() + GRACE);
                }
                () = sleep_until_some(grace) => {
                    grace = None;
                    if let Some(running) = process.take() {
                        self.stop(running).await;
                    }
                }
                () = sleep(POLL), if process.is_some() => {
                    let exited = process.as_mut().map(Process::try_wait);
                    if let Some(Ok(Some(status))) = exited
                        && let Some(ended) = process.take()
                    {
                        grace = None;
                        ended.output_ended(OUTPUT_END).await;
                        self.ended(reason(status, false));
                    }
                }
                () = stopped(&mut stopping) => break,
            }
        }
        if let Some(running) = process.take() {
            self.stop(running).await;
        }
    }

    /// Starts a sclang, and tells it to the clients, or why it did not start.
    fn launch(&self) -> Option<Process> {
        let (output, on_event) = (self.output.clone(), self.on_event.clone());
        let on_stdin_error = move |error: io::Error| note(&output, &*on_event, Event::StdinFailed(error.to_string()));
        match start(&self.launch.path, self.launch.port, on_stdin_error) {
            Ok(mut process) => {
                *lock(&self.stdin) = Some(process.stdin());
                // The line of the start comes before the first output of sclang.
                note(&self.output, &*self.on_event, Event::SclangStarted(process.pid()));
                process.read_output(&self.output, self.launch.echo);
                self.set(State::Running(process.pid()));
                Some(process)
            }
            Err(error) => {
                self.ended(error);
                None
            }
        }
    }

    /// Stops `process`, then tells why it ended.
    async fn stop(&self, mut process: Process) {
        *lock(&self.stdin) = None;
        self.set(State::Stopping(process.pid()));
        let reason = match process.stop(KILL_AFTER).await {
            Ok((status, killed)) => reason(status, killed),
            Err(error) => format!("cannot stop sclang: {error}"),
        };
        process.output_ended(OUTPUT_END).await;
        self.ended(reason);
    }

    /// Tells the clients that sclang ended, for `reason`, and drops the messages that wait for its language server.
    fn ended(&self, reason: String) {
        *lock(&self.stdin) = None;
        if let Some(lsp) = &self.lsp {
            lsp.drop_queue();
        }
        note(&self.output, &*self.on_event, Event::SclangStopped(reason.clone()));
        self.set(State::Stopped(Some(reason)));
    }

    fn set(&self, state: State) {
        self.state.send_replace(state.clone());
        let _ = self.changes.send(state);
    }
}

/// Resolves at `deadline`, or never without one.
async fn sleep_until_some(deadline: Option<Instant>) {
    match deadline {
        Some(deadline) => sleep_until(deadline).await,
        None => std::future::pending().await,
    }
}

/// Writes the line of `event` to the ring, then gives `event` to the host.
fn note(output: &Output, on_event: &(dyn Fn(Event) + Send + Sync), event: Event) {
    let (stream, line) = match &event {
        Event::StdinDropped | Event::StdinFailed(_) => (Stream::Err, format!("ERROR: {event}\n")),
        _ => (Stream::Out, format!("{event}\n")),
    };
    output.push(stream, Bytes::from(line));
    on_event(event);
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
pub(crate) mod tests {
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};

    use super::*;

    /// An empty directory with an executable `sclang` that runs `body`, and the path of that `sclang`.
    pub(crate) fn fake_sclang(name: &str, body: &str) -> (PathBuf, String) {
        let dir = std::env::temp_dir().join(format!("sc-app-sclang-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("sclang");
        std::fs::write(&script, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        (dir, script.to_string_lossy().into_owned())
    }

    /// The lock of every spawn of the tests, and of every socket that they open on a port of their choice.
    pub(crate) fn spawning() -> MutexGuard<'static, ()> {
        // On macOS, std sets close-on-exec on a new socket in a second call, and a child spawned in between by another
        // thread keeps the socket. Measured: children of `exec sleep 1` held a closed UDP port for 1 s.
        static SPAWNS: Mutex<()> = Mutex::new(());
        lock(&SPAWNS)
    }

    /// A UDP port where nothing listens now.
    pub(crate) fn free_port() -> u16 {
        let _spawning = spawning();
        UdpSocket::bind(("0.0.0.0", 0)).unwrap().local_addr().unwrap().port()
    }

    /// A UDP port where nothing listens now, below the ephemeral ports of macOS, which start at 49152: no socket that
    /// binds port 0 takes it. Each call in this process gives another port.
    pub(crate) fn sclang_port() -> u16 {
        static NEXT: std::sync::atomic::AtomicU16 = std::sync::atomic::AtomicU16::new(0);
        let _spawning = spawning();
        loop {
            let port = 40_000 + NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed) % 9_000;
            if UdpSocket::bind(("0.0.0.0", port)).is_ok() {
                return port;
            }
        }
    }

    /// `start` on a free port, with a new ring, and the port. A parallel test can take the port between `free_port`
    /// and the check of `start`: 1 run in 10 of these tests alone did. So a busy port gets another pick.
    fn start_on_free_port(
        path: &str,
        on_stdin_error: impl Fn(io::Error) + Send + Clone + 'static,
    ) -> Result<(Process, u16, Arc<Output>), String> {
        for _ in 0..100 {
            let (port, output) = (free_port(), Output::new());
            match start(path, port, on_stdin_error.clone()) {
                Err(error) if error.starts_with(&format!("UDP port {port} is busy")) => continue,
                started => {
                    return started.map(|mut process| {
                        process.read_output(&output, false);
                        (process, port, output)
                    });
                }
            }
        }
        panic!("every UDP port that free_port gave was busy");
    }

    async fn wait_for_file(path: &Path) -> String {
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if let Ok(text) = std::fs::read_to_string(path)
                && text.ends_with('\n')
            {
                return text;
            }
            sleep(Duration::from_millis(20)).await;
        }
        panic!("{} never appeared", path.display());
    }

    /// The text of the chunks of `stream` in the ring.
    fn text(output: &Output, stream: Stream) -> String {
        let bytes: Vec<u8> = output.since(0).into_iter().filter(|chunk| chunk.stream == stream).flat_map(|chunk| chunk.bytes.to_vec()).collect();
        String::from_utf8(bytes).unwrap()
    }

    #[tokio::test]
    async fn sclang_gets_the_rpc_ide_and_the_port_then_exits_when_its_stdin_closes() {
        let (dir, path) = fake_sclang("args", r#"echo "$* $SCLANG_RPC_PORT" > "$(dirname "$0")/args"; exec cat > /dev/null"#);
        let (mut sclang, port, _) = start_on_free_port(&path, |_| {}).unwrap();
        assert_eq!(wait_for_file(&dir.join("args")).await, format!("-i rpc -u {port} {port}\n"));
        let stopping = Instant::now();
        let (status, killed) = sclang.stop(Duration::from_secs(5)).await.unwrap();
        assert!(status.success() && !killed, "{status} {killed}");
        assert!(stopping.elapsed() < Duration::from_secs(2), "{:?}", stopping.elapsed());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn the_writer_reaches_sclang_and_its_output_reaches_the_ring() {
        let (dir, path) = fake_sclang("pipes", r#"echo out; echo err >&2; exec cat > "$(dirname "$0")/stdin""#);
        let (mut sclang, _, output) = start_on_free_port(&path, |_| {}).unwrap();
        sclang.stdin().write(b"1 + 2\x0c".to_vec());
        sclang.stop(Duration::from_secs(5)).await.unwrap();
        sclang.output_ended(Duration::from_secs(5)).await;
        assert_eq!((text(&output, Stream::Out), text(&output, Stream::Err)), ("out\n".into(), "err\n".into()));
        assert_eq!(std::fs::read(dir.join("stdin")).unwrap(), b"1 + 2\x0c");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn sclang_outlives_the_reader_of_its_output() {
        // The fake posts after the end of its stdin, as sclang does on its way out, then leaves a file.
        let (dir, path) = fake_sclang("sigpipe", r#"cat > /dev/null; echo bye; echo bye >&2; touch "$(dirname "$0")/quit""#);
        let (stdout, sclang_stdout) = output_socket().unwrap();
        let (stderr, sclang_stderr) = output_socket().unwrap();
        let spawning = spawning();
        let mut child = Command::new(&path)
            .stdin(Stdio::piped())
            .stdout(Stdio::from(OwnedFd::from(sclang_stdout)))
            .stderr(Stdio::from(OwnedFd::from(sclang_stderr)))
            .spawn()
            .unwrap();
        drop(spawning);
        drop((stdout, stderr));
        drop(child.stdin.take());
        child.wait().unwrap();
        assert!(dir.join("quit").exists(), "SIGPIPE killed the fake before its end");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn the_children_of_sclang_keep_the_default_sigpipe() {
        // With SIGPIPE ignored, yes would write "Broken pipe" to its stderr when head exits, instead of dying quietly.
        let body = r#"yes 2> "$(dirname "$0")/yes-errors" | head -1 > /dev/null; echo done > "$(dirname "$0")/done"; exec cat > /dev/null"#;
        let (dir, path) = fake_sclang("children", body);
        let (mut sclang, ..) = start_on_free_port(&path, |_| {}).unwrap();
        wait_for_file(&dir.join("done")).await;
        sclang.stop(Duration::from_secs(5)).await.unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("yes-errors")).unwrap(), "");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_failed_write_to_stdin_reaches_its_callback() {
        let (dir, path) = fake_sclang("closed-stdin", "exec 0<&-; exec sleep 60");
        let (errors, received) = std::sync::mpsc::channel();
        let on_error = move |error: io::Error| {
            let _ = errors.send(error.kind());
        };
        let (mut sclang, ..) = start_on_free_port(&path, on_error).unwrap();
        // More than a pipe holds: the write waits until the fake closes its stdin, if it has not yet.
        sclang.stdin().write(vec![b'a'; 1 << 17]);
        assert_eq!(received.recv_timeout(Duration::from_secs(5)), Ok(io::ErrorKind::BrokenPipe));
        sclang.stop(Duration::from_millis(100)).await.unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_sclang_that_ignores_its_stdin_is_killed_after_the_grace() {
        let (dir, path) = fake_sclang("stubborn", "exec sleep 60");
        let (mut sclang, ..) = start_on_free_port(&path, |_| {}).unwrap();
        let stopping = Instant::now();
        let (status, killed) = sclang.stop(Duration::from_millis(300)).await.unwrap();
        let elapsed = stopping.elapsed();
        assert!(killed && status.signal() == Some(9), "{status}");
        assert!(elapsed >= Duration::from_millis(300) && elapsed < Duration::from_secs(2), "{elapsed:?}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_start_that_waits_while_the_bridge_stops_runs_nothing() {
        let (dir, path) = fake_sclang("late-start", r#"touch "$(dirname "$0")/ran"; exec cat > /dev/null"#);
        // The order and the stop are both ready, and `select!` polls its branches from a random one. Without the check of
        // `stopping`, 44 runs in 200 started sclang.
        for _ in 0..50 {
            let (_connected, connected) = watch::channel(false);
            let (stopping, stopping_rx) = watch::channel(false);
            let launch = Launch { path: path.clone(), port: free_port(), echo: false };
            let (sclang, life) = Sclang::spawn(launch, Output::new(), Arc::new(|_: Event| {}), connected, stopping_rx, None);
            stopping.send(true).unwrap();
            sclang.start();
            tokio::time::timeout(Duration::from_secs(5), life).await.expect("the life ends").unwrap();
            assert!(!dir.join("ran").exists(), "a start ran sclang during the stop of the bridge");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_busy_port_gives_an_error_and_runs_nothing() {
        let (dir, path) = fake_sclang("busy", r#"touch "$(dirname "$0")/ran""#);
        let taken = UdpSocket::bind(("0.0.0.0", 0)).unwrap();
        let port = taken.local_addr().unwrap().port();
        let error = start(&path, port, |_| {}).err().unwrap();
        assert!(error.contains(&format!("UDP port {port} is busy")), "{error}");
        thread::sleep(Duration::from_millis(100));
        assert!(!dir.join("ran").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_missing_sclang_gives_an_error_with_its_path() {
        let error = start_on_free_port("/nowhere/sclang", |_| {}).err().unwrap();
        assert!(error.starts_with("cannot run /nowhere/sclang: "), "{error}");
    }

    #[test]
    fn a_reason_names_the_code_the_signal_or_the_kill() {
        assert_eq!(reason(ExitStatus::from_raw(0), false), "exited with code 0");
        assert_eq!(reason(ExitStatus::from_raw(3 << 8), false), "exited with code 3");
        assert_eq!(reason(ExitStatus::from_raw(9), false), "ended by signal 9");
        assert_eq!(reason(ExitStatus::from_raw(9), true), "killed 1s after the close of its stdin");
    }
}
