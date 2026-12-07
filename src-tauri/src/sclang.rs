//! sclang as a child process of the app, on the UDP port of the configuration.

use std::io;
use std::net::UdpSocket;
use std::os::fd::OwnedFd;
use std::os::unix::net::UnixStream;
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use sclang_bridge::stdio::StdinWriter;

/// A running sclang, whose stdin a `StdinWriter` owns.
pub struct Sclang {
    child: Child,
    stdin: StdinWriter,
    /// The ends of the app of the sockets of the stdout and the stderr of sclang.
    output: Option<(UnixStream, UnixStream)>,
}

/// Starts `path -i rpc -u port`, with `SCLANG_RPC_PORT` set to `port`. With `capture_output`, its stdout and stderr are
/// sockets, whose other ends `take_output` gives; without it, they are those of the app. `on_stdin_error` gets the
/// error of each write to the stdin of sclang that fails. Fails when `port` is busy: sclang would then take the next
/// free port, and the bridge would talk to whatever listens on `port`.
pub fn start(
    path: &str,
    port: u16,
    capture_output: bool,
    on_stdin_error: impl Fn(io::Error) + Send + 'static,
) -> Result<Sclang, String> {
    if UdpSocket::bind(("0.0.0.0", port)).is_err() {
        return Err(format!("UDP port {port} is busy: another sclang may be listening there"));
    }
    let mut command = Command::new(path);
    command.args(["-i", "rpc", "-u", &port.to_string()]).env("SCLANG_RPC_PORT", port.to_string()).stdin(Stdio::piped());
    let output = if capture_output {
        let cannot = |e: io::Error| format!("cannot make the output of sclang: {e}");
        let (stdout, sclang_stdout) = output_socket().map_err(cannot)?;
        let (stderr, sclang_stderr) = output_socket().map_err(cannot)?;
        command.stdout(Stdio::from(OwnedFd::from(sclang_stdout))).stderr(Stdio::from(OwnedFd::from(sclang_stderr)));
        Some((stdout, stderr))
    } else {
        None
    };
    let mut child = command.spawn().map_err(|e| format!("cannot run {path}: {e}"))?;
    let stdin = StdinWriter::spawn(child.stdin.take().expect("stdin is piped"), on_stdin_error);
    Ok(Sclang { child, stdin, output })
}

/// Two connected Unix sockets: the end of the app, and the end of sclang, with SO_NOSIGPIPE.
fn output_socket() -> io::Result<(UnixStream, UnixStream)> {
    let (app, sclang) = UnixStream::pair()?;
    // "The stdio of sclang" in `docs/bridge.md` says why a socket with SO_NOSIGPIPE, and not a pipe.
    socket2::SockRef::from(&sclang).set_nosigpipe(true)?;
    Ok((app, sclang))
}

impl Sclang {
    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    pub fn stdin(&self) -> StdinWriter {
        self.stdin.clone()
    }

    /// The ends of the app of the stdout and the stderr of sclang, once, if `start` captured them.
    pub fn take_output(&mut self) -> Option<(UnixStream, UnixStream)> {
        self.output.take()
    }

    /// Closes the stdin of sclang, which then quits its servers and exits; kills it if it still runs
    /// after `grace`. A kill alone would leave scsynth running.
    pub fn stop(mut self, grace: Duration) -> io::Result<()> {
        self.stdin.close();
        let deadline = Instant::now() + grace;
        while Instant::now() < deadline {
            if self.child.try_wait()?.is_some() {
                return Ok(());
            }
            thread::sleep(Duration::from_millis(20));
        }
        self.child.kill()?;
        self.child.wait().map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};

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

    /// `start` on a free port, and the port. A parallel test can take the port between `free_port` and the check of
    /// `start`: 1 run in 10 of these tests alone did. So a busy port gets another pick.
    fn start_on_free_port(
        path: &str,
        capture_output: bool,
        on_stdin_error: impl Fn(io::Error) + Send + Clone + 'static,
    ) -> Result<(Sclang, u16), String> {
        for _ in 0..100 {
            let port = free_port();
            match start(path, port, capture_output, on_stdin_error.clone()) {
                Err(error) if error.starts_with(&format!("UDP port {port} is busy")) => continue,
                started => return started.map(|sclang| (sclang, port)),
            }
        }
        panic!("every UDP port that free_port gave was busy");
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

    #[test]
    fn sclang_gets_the_rpc_ide_and_the_port_then_exits_when_its_stdin_closes() {
        let (dir, path) = fake_sclang("args", r#"echo "$* $SCLANG_RPC_PORT" > "$(dirname "$0")/args"; exec cat > /dev/null"#);
        let (sclang, port) = start_on_free_port(&path, false, |_| {}).unwrap();
        assert_eq!(wait_for_file(&dir.join("args")), format!("-i rpc -u {port} {port}\n"));
        let stopping = Instant::now();
        sclang.stop(Duration::from_secs(5)).unwrap();
        assert!(stopping.elapsed() < Duration::from_secs(2), "{:?}", stopping.elapsed());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_writer_and_the_piped_output_reach_sclang() {
        let (dir, path) = fake_sclang("pipes", r#"echo out; echo err >&2; exec cat > "$(dirname "$0")/stdin""#);
        let (mut sclang, _) = start_on_free_port(&path, true, |_| {}).unwrap();
        let (mut stdout, mut stderr) = sclang.take_output().expect("the output is piped");
        assert!(sclang.take_output().is_none());
        sclang.stdin().write(b"1 + 2\x0c".to_vec());
        sclang.stop(Duration::from_secs(5)).unwrap();
        let mut text = String::new();
        std::io::Read::read_to_string(&mut stdout, &mut text).unwrap();
        std::io::Read::read_to_string(&mut stderr, &mut text).unwrap();
        assert_eq!(text, "out\nerr\n");
        assert_eq!(std::fs::read(dir.join("stdin")).unwrap(), b"1 + 2\x0c");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn sclang_outlives_the_reader_of_its_output() {
        // The fake posts after the end of its stdin, as sclang does on its way out, then leaves a file.
        let (dir, path) = fake_sclang("sigpipe", r#"cat > /dev/null; echo bye; echo bye >&2; touch "$(dirname "$0")/quit""#);
        let (mut sclang, _) = start_on_free_port(&path, true, |_| {}).unwrap();
        drop(sclang.take_output());
        sclang.stop(Duration::from_secs(5)).unwrap();
        assert!(dir.join("quit").exists(), "SIGPIPE killed the fake before its end");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_children_of_sclang_keep_the_default_sigpipe() {
        // With SIGPIPE ignored, yes would write "Broken pipe" to its stderr when head exits, instead of dying quietly.
        let body = r#"yes 2> "$(dirname "$0")/yes-errors" | head -1 > /dev/null; echo done > "$(dirname "$0")/done"; exec cat > /dev/null"#;
        let (dir, path) = fake_sclang("children", body);
        let (sclang, _) = start_on_free_port(&path, true, |_| {}).unwrap();
        wait_for_file(&dir.join("done"));
        sclang.stop(Duration::from_secs(5)).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("yes-errors")).unwrap(), "");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_failed_write_to_stdin_reaches_its_callback() {
        let (dir, path) = fake_sclang("closed-stdin", "exec 0<&-; exec sleep 60");
        let (errors, received) = std::sync::mpsc::channel();
        let on_error = move |error: io::Error| {
            let _ = errors.send(error.kind());
        };
        let (sclang, _) = start_on_free_port(&path, false, on_error).unwrap();
        // More than a pipe holds: the write waits until the fake closes its stdin, if it has not yet.
        sclang.stdin().write(vec![b'a'; 1 << 17]);
        assert_eq!(received.recv_timeout(Duration::from_secs(5)), Ok(io::ErrorKind::BrokenPipe));
        sclang.stop(Duration::from_millis(100)).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_sclang_that_ignores_its_stdin_is_killed_after_the_grace() {
        let (dir, path) = fake_sclang("stubborn", "exec sleep 60");
        let (sclang, _) = start_on_free_port(&path, false, |_| {}).unwrap();
        let stopping = Instant::now();
        sclang.stop(Duration::from_millis(300)).unwrap();
        let elapsed = stopping.elapsed();
        assert!(elapsed >= Duration::from_millis(300) && elapsed < Duration::from_secs(2), "{elapsed:?}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_busy_port_gives_an_error_and_runs_nothing() {
        let (dir, path) = fake_sclang("busy", r#"touch "$(dirname "$0")/ran""#);
        let taken = UdpSocket::bind(("0.0.0.0", 0)).unwrap();
        let port = taken.local_addr().unwrap().port();
        let error = start(&path, port, false, |_| {}).err().unwrap();
        assert!(error.contains(&format!("UDP port {port} is busy")), "{error}");
        thread::sleep(Duration::from_millis(100));
        assert!(!dir.join("ran").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_missing_sclang_gives_an_error_with_its_path() {
        let error = start_on_free_port("/nowhere/sclang", false, |_| {}).err().unwrap();
        assert!(error.starts_with("cannot run /nowhere/sclang: "), "{error}");
    }
}
