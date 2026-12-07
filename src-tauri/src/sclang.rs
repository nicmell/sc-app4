//! sclang as a child process of the app, on the UDP port of the configuration.

use std::io;
use std::net::UdpSocket;
use std::os::unix::process::CommandExt;
use std::process::{Child, ChildStderr, ChildStdout, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use crate::stdio::StdinWriter;

/// A running sclang, whose stdin a `StdinWriter` owns.
pub struct Sclang {
    child: Child,
    stdin: StdinWriter,
}

/// Starts `path -i rpc -u port`, with `SCLANG_RPC_PORT` set to `port`. With `pipe_output`, its stdout and stderr are
/// pipes, which `take_output` gives; without it, they are those of the app. Fails when `port` is busy: sclang would
/// then take the next free port, and the bridge would talk to whatever listens on `port`.
pub fn start(path: &str, port: u16, pipe_output: bool) -> Result<Sclang, String> {
    if UdpSocket::bind(("0.0.0.0", port)).is_err() {
        return Err(format!("UDP port {port} is busy: another sclang may be listening there"));
    }
    let mut command = Command::new(path);
    command.args(["-i", "rpc", "-u", &port.to_string()]).env("SCLANG_RPC_PORT", port.to_string()).stdin(Stdio::piped());
    if pipe_output {
        command.stdout(Stdio::piped()).stderr(Stdio::piped());
    }
    // When the app dies, its pipes close, and the next post of sclang would raise SIGPIPE: on 2026-12-07 that killed
    // sclang before ShutDown, so scsynth stayed. Ignored, the post fails, and sclang quits its servers.
    // SAFETY: signal is async-signal-safe, so it can run between the fork and the exec.
    unsafe {
        command.pre_exec(|| {
            libc::signal(libc::SIGPIPE, libc::SIG_IGN);
            Ok(())
        });
    }
    let mut child = command.spawn().map_err(|e| format!("cannot run {path}: {e}"))?;
    let stdin = StdinWriter::spawn(child.stdin.take().expect("stdin is piped"));
    Ok(Sclang { child, stdin })
}

impl Sclang {
    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    pub fn stdin(&self) -> StdinWriter {
        self.stdin.clone()
    }

    /// The stdout and the stderr of sclang, once, if `start` piped them.
    pub fn take_output(&mut self) -> Option<(ChildStdout, ChildStderr)> {
        Some((self.child.stdout.take()?, self.child.stderr.take()?))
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
    fn start_on_free_port(path: &str, pipe_output: bool) -> Result<(Sclang, u16), String> {
        for _ in 0..100 {
            let port = free_port();
            match start(path, port, pipe_output) {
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
        let (sclang, port) = start_on_free_port(&path, false).unwrap();
        assert_eq!(wait_for_file(&dir.join("args")), format!("-i rpc -u {port} {port}\n"));
        let stopping = Instant::now();
        sclang.stop(Duration::from_secs(5)).unwrap();
        assert!(stopping.elapsed() < Duration::from_secs(2), "{:?}", stopping.elapsed());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_writer_and_the_piped_output_reach_sclang() {
        let (dir, path) = fake_sclang("pipes", r#"echo out; echo err >&2; exec cat > "$(dirname "$0")/stdin""#);
        let (mut sclang, _) = start_on_free_port(&path, true).unwrap();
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
        let (mut sclang, _) = start_on_free_port(&path, true).unwrap();
        drop(sclang.take_output());
        sclang.stop(Duration::from_secs(5)).unwrap();
        assert!(dir.join("quit").exists(), "SIGPIPE killed the fake before its end");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_sclang_that_ignores_its_stdin_is_killed_after_the_grace() {
        let (dir, path) = fake_sclang("stubborn", "exec sleep 60");
        let (sclang, _) = start_on_free_port(&path, false).unwrap();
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
        let error = start(&path, port, false).err().unwrap();
        assert!(error.contains(&format!("UDP port {port} is busy")), "{error}");
        thread::sleep(Duration::from_millis(100));
        assert!(!dir.join("ran").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_missing_sclang_gives_an_error_with_its_path() {
        let error = start_on_free_port("/nowhere/sclang", false).err().unwrap();
        assert!(error.starts_with("cannot run /nowhere/sclang: "), "{error}");
    }
}
