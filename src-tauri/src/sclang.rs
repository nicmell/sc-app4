//! sclang as a child process of the app, on the UDP port of the configuration.

use std::io::{self, Read, Write};
use std::net::UdpSocket;
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// One of the output streams of sclang.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stream {
    Stdout,
    Stderr,
}

impl Stream {
    pub fn name(self) -> &'static str {
        match self {
            Stream::Stdout => "stdout",
            Stream::Stderr => "stderr",
        }
    }
}

/// A running sclang.
pub struct Sclang {
    child: Arc<Mutex<Child>>,
    stdin: Option<ChildStdin>,
}

/// Starts `path -i rpc -u port`, with `--include-path` for each folder of `include_paths` and `SCLANG_RPC_PORT` set to
/// `port`. Each chunk of its stdout and its stderr goes to `on_output`, and to the same stream of the app. At its exit,
/// `on_exit` gets its code, or None after a signal. Fails when `port` is busy: sclang would then take the next free
/// port, and the bridge would talk to whatever listens on `port`.
pub fn start(
    path: &str,
    port: u16,
    include_paths: &[PathBuf],
    on_output: impl Fn(Stream, &[u8]) + Send + Sync + 'static,
    on_exit: impl FnOnce(Option<i32>) + Send + 'static,
) -> Result<Sclang, String> {
    if !is_free(port) {
        return Err(format!("UDP port {port} is busy: another sclang may be listening there"));
    }
    let mut command = Command::new(path);
    command.args(["-i", "rpc", "-u", &port.to_string()]);
    for folder in include_paths {
        command.arg("--include-path").arg(folder);
    }
    // After the app dies, the first write of sclang to its pipes would raise SIGPIPE, and kill it before it quits
    // scsynth. Ignored, the write fails, and sclang quits its servers when its stdin closes. Rust resets SIGPIPE in
    // the child before this hook runs, and signal() is safe after a fork.
    unsafe {
        command.pre_exec(|| {
            libc::signal(libc::SIGPIPE, libc::SIG_IGN);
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
    let stdin = child.stdin.take();
    let on_output: Arc<dyn Fn(Stream, &[u8]) + Send + Sync> = Arc::new(on_output);
    if let Some(stdout) = child.stdout.take() {
        forward(stdout, Stream::Stdout, on_output.clone());
    }
    if let Some(stderr) = child.stderr.take() {
        forward(stderr, Stream::Stderr, on_output);
    }
    let child = Arc::new(Mutex::new(child));
    watch(child.clone(), on_exit);
    Ok(Sclang { child, stdin })
}

fn is_free(port: u16) -> bool {
    UdpSocket::bind(("0.0.0.0", port)).is_ok()
}

/// Waits until nothing holds the UDP `port`, for at most `timeout`. Answers whether it is free.
pub fn wait_for_free_port(port: u16, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while !is_free(port) {
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(50));
    }
    true
}

/// Reads `pipe` until it closes, and gives each chunk to `on_output` and to `stream` of the app. It reads on when
/// nobody listens any more, because sclang blocks once a pipe is full.
fn forward(mut pipe: impl Read + Send + 'static, stream: Stream, on_output: Arc<dyn Fn(Stream, &[u8]) + Send + Sync>) {
    thread::spawn(move || {
        let mut buffer = [0; 8192];
        loop {
            match pipe.read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => {
                    let chunk = &buffer[..n];
                    let _ = match stream {
                        Stream::Stdout => io::stdout().write_all(chunk),
                        Stream::Stderr => io::stderr().write_all(chunk),
                    };
                    on_output(stream, chunk);
                }
                Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
                Err(_) => break,
            }
        }
    });
}

/// Polls the exit of `child`, and gives its code to `on_exit`. A blocking wait would hold the lock that `stop` needs
/// to kill it.
fn watch(child: Arc<Mutex<Child>>, on_exit: impl FnOnce(Option<i32>) + Send + 'static) {
    thread::spawn(move || {
        let code = loop {
            match child.lock().unwrap().try_wait() {
                Ok(Some(status)) => break status.code(),
                Ok(None) => {}
                Err(_) => break None,
            }
            thread::sleep(Duration::from_millis(50));
        };
        on_exit(code);
    });
}

impl Sclang {
    pub fn pid(&self) -> u32 {
        self.child.lock().unwrap().id()
    }

    /// Closes the stdin of sclang, which then quits its servers and exits; kills it if it still runs
    /// after `grace`. A kill alone would leave scsynth running.
    pub fn stop(mut self, grace: Duration) -> io::Result<()> {
        drop(self.stdin.take());
        let deadline = Instant::now() + grace;
        while Instant::now() < deadline {
            if self.child.lock().unwrap().try_wait()?.is_some() {
                return Ok(());
            }
            thread::sleep(Duration::from_millis(20));
        }
        let mut child = self.child.lock().unwrap();
        child.kill()?;
        child.wait().map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::path::Path;
    use std::sync::mpsc;

    /// An empty directory with an executable `sclang` that runs `body`.
    fn fake_sclang(name: &str, body: &str) -> (PathBuf, String) {
        let dir = std::env::temp_dir().join(format!("sc-app-sclang-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("sclang");
        std::fs::write(&script, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        (dir, script.to_string_lossy().into_owned())
    }

    fn free_port() -> u16 {
        UdpSocket::bind(("0.0.0.0", 0)).unwrap().local_addr().unwrap().port()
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

    /// `start` with no include paths, and callbacks that do nothing.
    fn start_quiet(path: &str, port: u16) -> Result<Sclang, String> {
        start(path, port, &[], |_, _| {}, |_| {})
    }

    #[test]
    fn sclang_gets_the_rpc_ide_the_port_and_the_include_paths_then_exits_when_its_stdin_closes() {
        let (dir, path) = fake_sclang("args", r#"echo "$* $SCLANG_RPC_PORT" > "$(dirname "$0")/args"; exec cat > /dev/null"#);
        let port = free_port();
        let folders = [PathBuf::from("/plugins/a/sclang"), PathBuf::from("/plugins/b/sc")];
        let sclang = start(&path, port, &folders, |_, _| {}, |_| {}).unwrap();
        assert_eq!(
            wait_for_file(&dir.join("args")),
            format!("-i rpc -u {port} --include-path /plugins/a/sclang --include-path /plugins/b/sc {port}\n")
        );
        let stopping = Instant::now();
        sclang.stop(Duration::from_secs(5)).unwrap();
        assert!(stopping.elapsed() < Duration::from_secs(2), "{:?}", stopping.elapsed());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_output_of_sclang_goes_to_on_output_by_stream_and_its_exit_code_to_on_exit() {
        let (dir, path) = fake_sclang("output", "printf 'post\\n'; printf 'warning\\n' >&2; exit 3");
        let output = Arc::new(Mutex::new(Vec::<(Stream, Vec<u8>)>::new()));
        let (exited, exit) = mpsc::channel();
        let chunks = output.clone();
        start(&path, free_port(), &[], move |stream, bytes| chunks.lock().unwrap().push((stream, bytes.to_vec())), move |code| {
            exited.send(code).unwrap();
        })
        .unwrap();
        assert_eq!(exit.recv_timeout(Duration::from_secs(5)).unwrap(), Some(3));
        let of = |stream| output.lock().unwrap().iter().filter(|(s, _)| *s == stream).flat_map(|(_, bytes)| bytes.clone()).collect::<Vec<u8>>();
        // The readers can still hold the last chunk when the exit comes.
        let deadline = Instant::now() + Duration::from_secs(2);
        while (of(Stream::Stdout) != b"post\n" || of(Stream::Stderr) != b"warning\n") && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(of(Stream::Stdout), b"post\n");
        assert_eq!(of(Stream::Stderr), b"warning\n");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_sclang_that_ignores_its_stdin_is_killed_after_the_grace_and_has_no_exit_code() {
        let (dir, path) = fake_sclang("stubborn", "exec sleep 60");
        let (exited, exit) = mpsc::channel();
        let sclang = start(&path, free_port(), &[], |_, _| {}, move |code| exited.send(code).unwrap()).unwrap();
        let stopping = Instant::now();
        sclang.stop(Duration::from_millis(300)).unwrap();
        let elapsed = stopping.elapsed();
        assert!(elapsed >= Duration::from_millis(300) && elapsed < Duration::from_secs(2), "{elapsed:?}");
        assert_eq!(exit.recv_timeout(Duration::from_secs(5)).unwrap(), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn sclang_ignores_sigpipe_so_it_outlives_the_pipes_of_the_app() {
        let (dir, path) = fake_sclang("sigpipe", r#"kill -PIPE $$; echo survived > "$(dirname "$0")/sigpipe"; exec cat > /dev/null"#);
        let sclang = start_quiet(&path, free_port()).unwrap();
        assert_eq!(wait_for_file(&dir.join("sigpipe")), "survived\n");
        sclang.stop(Duration::from_secs(5)).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_wait_for_a_port_ends_when_its_holder_lets_it_go() {
        let holder = UdpSocket::bind(("0.0.0.0", 0)).unwrap();
        let port = holder.local_addr().unwrap().port();
        assert!(!wait_for_free_port(port, Duration::from_millis(100)));
        let release = thread::spawn(move || {
            thread::sleep(Duration::from_millis(200));
            drop(holder);
        });
        let waiting = Instant::now();
        assert!(wait_for_free_port(port, Duration::from_secs(5)));
        assert!(waiting.elapsed() < Duration::from_secs(2), "{:?}", waiting.elapsed());
        release.join().unwrap();
    }

    #[test]
    fn a_busy_port_gives_an_error_and_runs_nothing() {
        let (dir, path) = fake_sclang("busy", r#"touch "$(dirname "$0")/ran""#);
        let taken = UdpSocket::bind(("0.0.0.0", 0)).unwrap();
        let port = taken.local_addr().unwrap().port();
        let error = start_quiet(&path, port).err().unwrap();
        assert!(error.contains(&format!("UDP port {port} is busy")), "{error}");
        thread::sleep(Duration::from_millis(100));
        assert!(!dir.join("ran").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_missing_sclang_gives_an_error_with_its_path() {
        let error = start_quiet("/nowhere/sclang", free_port()).err().unwrap();
        assert!(error.starts_with("cannot run /nowhere/sclang: "), "{error}");
    }
}
