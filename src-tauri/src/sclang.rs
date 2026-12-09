//! sclang as a child process of the app, on the UDP port of the configuration.

use std::io::{self, Read, Write};
use std::net::UdpSocket;
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crate::lock;

/// How long the processes that sclang started get to end after its exit, before a kill.
const GROUP_GRACE: Duration = Duration::from_secs(2);

/// How long the output of sclang gets to reach its end after the end of its group.
const OUTPUT_GRACE: Duration = Duration::from_secs(1);

/// Gets each chunk of the output of sclang, with its stream.
type OnOutput = Arc<dyn Fn(Stream, &[u8]) + Send + Sync>;

/// One of the output streams of sclang.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Stream {
    Stdout,
    Stderr,
}

impl Stream {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Stdout => "stdout",
            Self::Stderr => "stderr",
        }
    }
}

/// A running sclang.
pub(crate) struct Sclang {
    child: Arc<Mutex<Child>>,
    stdin: Option<ChildStdin>,
    /// Gets a message once the watcher has given the exit of sclang to `on_exit`.
    done: Receiver<()>,
}

/// Starts `path -i rpc -u port`, with `--include-path` for each folder of `include_paths` and `SCLANG_RPC_PORT` set to
/// `port`. Each chunk of its stdout and its stderr goes to `on_output`, and to the same stream of the app. At its exit,
/// after the end of what it started and after the last chunk, `on_exit` gets its code, or None after a signal. Fails
/// when `port` is busy: sclang would then take the next free port, and the bridge would talk to whatever listens on
/// `port`.
pub(crate) fn start(
    path: &str,
    port: u16,
    include_paths: &[PathBuf],
    on_output: impl Fn(Stream, &[u8]) + Send + Sync + 'static,
    on_exit: impl FnOnce(Option<i32>) + Send + 'static,
) -> Result<Sclang, String> {
    if UdpSocket::bind(("0.0.0.0", port)).is_err() {
        return Err(format!(
            "UDP port {port} is busy: another sclang may be listening there"
        ));
    }
    let mut command = Command::new(path);
    command.args(["-i", "rpc", "-u", &port.to_string()]);
    for folder in include_paths {
        command.arg("--include-path").arg(folder);
    }
    command.process_group(0);
    // After the app dies, the first write of sclang to its pipes would raise SIGPIPE, and kill it before it quits
    // scsynth. Ignored, the write fails, and sclang quits its servers when its stdin closes. sclang passes the ignore
    // on to scsynth and to the children of unixCmd. Rust resets SIGPIPE in the child before this hook runs.
    // SAFETY: the hook runs in the child between fork and exec, and calls only signal(), which is async-signal-safe.
    unsafe {
        command.pre_exec(|| {
            ignore_sigpipe();
            Ok(())
        });
    }
    let mut child = command
        .env("SCLANG_RPC_PORT", port.to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot run {path}: {e}"))?;
    let group = child.id().cast_signed();
    let stdin = child.stdin.take();
    let on_output: OnOutput = Arc::new(on_output);
    let (reading, output_end) = mpsc::channel();
    if let Some(stdout) = child.stdout.take() {
        forward(
            stdout,
            Stream::Stdout,
            Arc::clone(&on_output),
            reading.clone(),
        );
    }
    if let Some(stderr) = child.stderr.take() {
        forward(stderr, Stream::Stderr, on_output, reading);
    }
    let child = Arc::new(Mutex::new(child));
    let (finished, done) = mpsc::channel();
    watch(Arc::clone(&child), group, output_end, on_exit, finished);
    Ok(Sclang { child, stdin, done })
}

/// Makes the process, and what it starts later, ignore SIGPIPE.
fn ignore_sigpipe() {
    // SAFETY: signal() with SIG_IGN reads and writes no memory of the process.
    unsafe { libc::signal(libc::SIGPIPE, libc::SIG_IGN) };
}

/// Reads `pipe` until it closes, and gives each chunk to `on_output` and to `stream` of the app. It holds `reading`
/// until then. It reads on when nobody listens any more, because sclang blocks once a pipe is full.
fn forward(
    mut pipe: impl Read + Send + 'static,
    stream: Stream,
    on_output: OnOutput,
    reading: Sender<()>,
) {
    thread::spawn(move || {
        let _reading = reading;
        let mut buffer = [0; 8192];
        loop {
            match pipe.read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => {
                    let chunk = &buffer[..n];
                    // An app without a terminal has nowhere to write: the chunk still goes to on_output.
                    drop(match stream {
                        Stream::Stdout => io::stdout().write_all(chunk),
                        Stream::Stderr => io::stderr().write_all(chunk),
                    });
                    on_output(stream, chunk);
                }
                Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
                Err(_) => break,
            }
        }
    });
}

/// Polls the exit of `child`: a blocking wait would hold the lock that `stop` needs to kill it. Then it ends the rest
/// of the process `group` of sclang, and waits until `output_end` disconnects, when the readers have read their pipes
/// to the end. Last, it gives the exit code to `on_exit`, and tells `finished`.
fn watch(
    child: Arc<Mutex<Child>>,
    group: i32,
    output_end: Receiver<()>,
    on_exit: impl FnOnce(Option<i32>) + Send + 'static,
    finished: Sender<()>,
) {
    thread::spawn(move || {
        let code = loop {
            let status = lock(&child).try_wait();
            match status {
                Ok(Some(status)) => break status.code(),
                Ok(None) => {}
                Err(_) => break None,
            }
            thread::sleep(Duration::from_millis(50));
        };
        end_group(group);
        let _ = output_end.recv_timeout(OUTPUT_GRACE);
        on_exit(code);
        let _ = finished.send(());
    });
}

/// Waits until no process of the process `group` of sclang runs, then kills the rest after `GROUP_GRACE`. A scsynth
/// that was still booting when sclang quit got no /quit from `Server.quitAll`, and a killed sclang quits nothing. Such
/// a scsynth holds the UDP port of sclang, because it inherits its socket, so no new sclang could start.
fn end_group(group: i32) {
    if wait_until(GROUP_GRACE, || !group_runs(group)) {
        return;
    }
    // SAFETY: killpg takes two integers, and reads and writes no memory of the process.
    unsafe { libc::killpg(group, libc::SIGKILL) };
    wait_until(GROUP_GRACE, || !group_runs(group));
}

fn group_runs(group: i32) -> bool {
    // Signal 0 only checks that a process of the group exists.
    // SAFETY: killpg takes two integers, and reads and writes no memory of the process.
    unsafe { libc::killpg(group, 0) == 0 }
}

/// Checks `ended` every 20 ms, until it holds or `timeout` passes. Answers whether it holds.
fn wait_until(timeout: Duration, mut ended: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        if ended() {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(20));
    }
}

impl Sclang {
    pub(crate) fn pid(&self) -> u32 {
        lock(&self.child).id()
    }

    /// Closes the stdin of sclang, which then quits its servers and exits, and kills it if it still runs after
    /// `grace`. A kill alone would leave scsynth running, so it returns once the watcher has ended the process group
    /// of sclang and given its exit to `on_exit`.
    pub(crate) fn stop(mut self, grace: Duration) -> io::Result<()> {
        drop(self.stdin.take());
        let deadline = Instant::now() + grace;
        while lock(&self.child).try_wait()?.is_none() {
            if Instant::now() >= deadline {
                lock(&self.child).kill()?;
                break;
            }
            thread::sleep(Duration::from_millis(20));
        }
        let _ = self
            .done
            .recv_timeout(GROUP_GRACE * 2 + OUTPUT_GRACE + Duration::from_secs(1));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::TempDir;
    use std::os::unix::fs::PermissionsExt;
    use std::path::Path;

    /// An empty directory with an executable `sclang` that runs `body`.
    fn fake_sclang(name: &str, body: &str) -> (TempDir, String) {
        let dir = TempDir::new(&format!("sclang-{name}"));
        let script = dir.join("sclang");
        std::fs::write(&script, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        (dir, script.to_string_lossy().into_owned())
    }

    /// Serializes the choice of a free port and the spawn of `start`. Until its exec, the child that `start` forks
    /// holds a copy of each socket of the process: the socket that found the free port of another test would keep
    /// that port busy for the check of `start`.
    static SPAWN: Mutex<()> = Mutex::new(());

    /// `start` on a free UDP port, which it returns with the running sclang.
    fn start_on_free_port(
        path: &str,
        include_paths: &[PathBuf],
        on_output: impl Fn(Stream, &[u8]) + Send + Sync + 'static,
        on_exit: impl FnOnce(Option<i32>) + Send + 'static,
    ) -> Result<(Sclang, u16), String> {
        let _spawn = lock(&SPAWN);
        let port = UdpSocket::bind(("0.0.0.0", 0))
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let sclang = start(path, port, include_paths, on_output, on_exit)?;
        Ok((sclang, port))
    }

    fn wait_for_file(path: &Path) -> String {
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if let Ok(text) = std::fs::read_to_string(path)
                && text.ends_with('\n')
            {
                return text;
            }
            thread::sleep(Duration::from_millis(20));
        }
        panic!("{} never appeared", path.display());
    }

    /// `start_on_free_port` with no include paths, and callbacks that do nothing.
    fn start_quiet(path: &str) -> Result<Sclang, String> {
        start_on_free_port(path, &[], |_, _| {}, |_| {}).map(|(sclang, _)| sclang)
    }

    #[test]
    fn sclang_gets_the_rpc_ide_the_port_and_the_include_paths_then_exits_when_its_stdin_closes() {
        let (dir, path) = fake_sclang(
            "args",
            r#"echo "$* $SCLANG_RPC_PORT" > "$(dirname "$0")/args"; exec cat > /dev/null"#,
        );
        let folders = [
            PathBuf::from("/plugins/a/sclang"),
            PathBuf::from("/plugins/b/sc"),
        ];
        let (sclang, port) = start_on_free_port(&path, &folders, |_, _| {}, |_| {}).unwrap();
        assert_eq!(
            wait_for_file(&dir.join("args")),
            format!(
                "-i rpc -u {port} --include-path /plugins/a/sclang --include-path /plugins/b/sc {port}\n"
            )
        );
        let stopping = Instant::now();
        sclang.stop(Duration::from_secs(5)).unwrap();
        assert!(
            stopping.elapsed() < Duration::from_secs(2),
            "{:?}",
            stopping.elapsed()
        );
    }

    #[test]
    fn the_output_goes_to_on_output_by_stream_and_the_exit_code_comes_after_the_last_chunk() {
        let (_dir, path) = fake_sclang(
            "output",
            "printf 'warning\\n' >&2; printf 'post\\n'; exit 3",
        );
        let events = Arc::new(Mutex::new(Vec::<String>::new()));
        let (chunks, end) = (Arc::clone(&events), Arc::clone(&events));
        let (exited, exit) = mpsc::channel();
        start_on_free_port(
            &path,
            &[],
            move |stream, bytes| {
                chunks.lock().unwrap().push(format!(
                    "{} {}",
                    stream.name(),
                    String::from_utf8_lossy(bytes)
                ));
            },
            move |code| {
                end.lock().unwrap().push(format!("exit {code:?}"));
                exited.send(()).unwrap();
            },
        )
        .unwrap();
        exit.recv_timeout(Duration::from_secs(5)).unwrap();
        let mut events = events.lock().unwrap().clone();
        assert_eq!(events.pop().as_deref(), Some("exit Some(3)"));
        events.sort();
        assert_eq!(events, ["stderr warning\n", "stdout post\n"]);
    }

    #[test]
    fn a_sclang_that_ignores_its_stdin_is_killed_after_the_grace_and_has_no_exit_code() {
        let (_dir, path) = fake_sclang("stubborn", "exec sleep 60");
        let (exited, exit) = mpsc::channel();
        let (sclang, _) = start_on_free_port(
            &path,
            &[],
            |_, _| {},
            move |code| exited.send(code).unwrap(),
        )
        .unwrap();
        let stopping = Instant::now();
        sclang.stop(Duration::from_millis(300)).unwrap();
        let elapsed = stopping.elapsed();
        assert!(
            elapsed >= Duration::from_millis(300) && elapsed < Duration::from_secs(2),
            "{elapsed:?}"
        );
        assert_eq!(exit.recv_timeout(Duration::from_secs(5)).unwrap(), None);
    }

    #[test]
    fn stop_ends_what_sclang_left_running_in_its_process_group() {
        let (dir, path) = fake_sclang(
            "group",
            r#"sleep 60 & echo $! > "$(dirname "$0")/child"; exec cat > /dev/null"#,
        );
        let sclang = start_quiet(&path).unwrap();
        let child: i32 = wait_for_file(&dir.join("child")).trim().parse().unwrap();
        sclang.stop(Duration::from_secs(5)).unwrap();
        assert_ne!(
            // SAFETY: kill takes two integers, and reads and writes no memory of the process.
            unsafe { libc::kill(child, 0) },
            0,
            "the child of sclang still runs"
        );
    }

    #[test]
    fn sclang_ignores_sigpipe_so_it_outlives_the_pipes_of_the_app() {
        let (dir, path) = fake_sclang(
            "sigpipe",
            r#"kill -PIPE $$; echo survived > "$(dirname "$0")/sigpipe"; exec cat > /dev/null"#,
        );
        let sclang = start_quiet(&path).unwrap();
        assert_eq!(wait_for_file(&dir.join("sigpipe")), "survived\n");
        sclang.stop(Duration::from_secs(5)).unwrap();
    }

    #[test]
    fn a_busy_port_gives_an_error_and_runs_nothing() {
        let (dir, path) = fake_sclang("busy", r#"touch "$(dirname "$0")/ran""#);
        let taken = UdpSocket::bind(("0.0.0.0", 0)).unwrap();
        let port = taken.local_addr().unwrap().port();
        let error = start(&path, port, &[], |_, _| {}, |_| {}).err().unwrap();
        assert!(
            error.contains(&format!("UDP port {port} is busy")),
            "{error}"
        );
        thread::sleep(Duration::from_millis(100));
        assert!(!dir.join("ran").exists());
    }

    #[test]
    fn a_missing_sclang_gives_an_error_with_its_path() {
        let error = start_quiet("/nowhere/sclang").err().unwrap();
        assert!(error.starts_with("cannot run /nowhere/sclang: "), "{error}");
    }
}
