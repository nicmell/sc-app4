//! sclang as a child process of the app, on the UDP port of the configuration.

use std::io;
use std::net::UdpSocket;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

/// A running sclang. Its stdout and stderr are those of the app.
pub struct Sclang {
    child: Child,
    stdin: Option<ChildStdin>,
}

/// Starts `path -i rpc -u port`, with `SCLANG_RPC_PORT` set to `port`, and `SCLANG_LSP_PORT` set to
/// `lsp_port` or removed. Fails when `port` is busy: sclang would then take the next free port, and
/// the bridge would talk to whatever listens on `port`.
pub fn start(path: &str, port: u16, lsp_port: Option<u16>) -> Result<Sclang, String> {
    if UdpSocket::bind(("0.0.0.0", port)).is_err() {
        return Err(format!("UDP port {port} is busy: another sclang may be listening there"));
    }
    let mut command = Command::new(path);
    command.args(["-i", "rpc", "-u", &port.to_string()]).env("SCLANG_RPC_PORT", port.to_string()).stdin(Stdio::piped());
    match lsp_port {
        Some(lsp_port) => command.env("SCLANG_LSP_PORT", lsp_port.to_string()),
        // A value from the environment of the app would send sclang to a port where nothing listens.
        None => command.env_remove("SCLANG_LSP_PORT"),
    };
    let mut child = command.spawn().map_err(|e| format!("cannot run {path}: {e}"))?;
    let stdin = child.stdin.take();
    Ok(Sclang { child, stdin })
}

impl Sclang {
    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    /// Closes the stdin of sclang, which then quits its servers and exits; kills it if it still runs
    /// after `grace`. A kill alone would leave scsynth running.
    pub fn stop(mut self, grace: Duration) -> io::Result<()> {
        drop(self.stdin.take());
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
    fn sclang_gets_the_rpc_ide_and_the_ports_then_exits_when_its_stdin_closes() {
        let (dir, path) = fake_sclang("args", r#"echo "$* $SCLANG_RPC_PORT $SCLANG_LSP_PORT" > "$(dirname "$0")/args"; exec cat > /dev/null"#);
        let port = free_port();
        let sclang = start(&path, port, Some(57_132)).unwrap();
        assert_eq!(wait_for_file(&dir.join("args")), format!("-i rpc -u {port} {port} 57132\n"));
        let stopping = Instant::now();
        sclang.stop(Duration::from_secs(5)).unwrap();
        assert!(stopping.elapsed() < Duration::from_secs(2), "{:?}", stopping.elapsed());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn without_a_port_for_the_language_server_sclang_gets_none() {
        let (dir, path) = fake_sclang("no-lsp", r#"echo "${SCLANG_LSP_PORT-none}" > "$(dirname "$0")/lsp"; exec cat > /dev/null"#);
        let sclang = start(&path, free_port(), None).unwrap();
        assert_eq!(wait_for_file(&dir.join("lsp")), "none\n");
        sclang.stop(Duration::from_secs(5)).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_sclang_that_ignores_its_stdin_is_killed_after_the_grace() {
        let (dir, path) = fake_sclang("stubborn", "exec sleep 60");
        let sclang = start(&path, free_port(), None).unwrap();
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
        let error = start(&path, port, None).err().unwrap();
        assert!(error.contains(&format!("UDP port {port} is busy")), "{error}");
        thread::sleep(Duration::from_millis(100));
        assert!(!dir.join("ran").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_missing_sclang_gives_an_error_with_its_path() {
        let error = start("/nowhere/sclang", free_port(), None).err().unwrap();
        assert!(error.starts_with("cannot run /nowhere/sclang: "), "{error}");
    }
}
