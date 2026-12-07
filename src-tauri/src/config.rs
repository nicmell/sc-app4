use std::ffi::OsString;
use std::fmt::Display;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

pub const DEFAULT_SCLANG: &str = "127.0.0.1:57120";
pub const DEFAULT_PORT: u16 = 57131;
pub const DEFAULT_SCLANG_PATH: &str = "/Applications/SuperCollider.app/Contents/MacOS/sclang";
pub const DEFAULT_LSP_PORT: u16 = 57132;

/// The app directory of a debug build, `SC_APP_DIR`, which holds `config/config.json` and `plugins/`. None in a
/// release build, and when `SC_APP_DIR` is missing or blank.
pub fn dev_app_dir() -> Option<PathBuf> {
    if cfg!(debug_assertions) { app_dir_of(std::env::var_os("SC_APP_DIR")) } else { None }
}

/// `app_dir`, unless it is missing or blank.
fn app_dir_of(app_dir: Option<OsString>) -> Option<PathBuf> {
    app_dir.filter(|dir| !dir.to_string_lossy().trim().is_empty()).map(PathBuf::from)
}

/// Contents of `config.json` in the app configuration directory: the UDP address of sclang, the
/// port of the WebSocket, the path of sclang, the channel of the language server, and the stdio of sclang.
#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    pub sclang: String,
    pub port: u16,
    pub sclang_path: String,
    pub lsp: LspConfig,
    pub stdio: StdioConfig,
}

/// The key `stdio`: whether the bridge reads the output of sclang and writes its stdin.
#[derive(Debug, Clone, PartialEq)]
pub struct StdioConfig {
    pub enabled: bool,
}

/// The key `lsp`: whether the app opens the channel of the language server, and the TCP port of
/// 127.0.0.1 where the bridge waits for sclang.
#[derive(Debug, Clone, PartialEq)]
pub struct LspConfig {
    pub enabled: bool,
    pub port: u16,
}

impl Config {
    /// The port of the UDP address of sclang.
    pub fn sclang_port(&self) -> u16 {
        self.sclang.rsplit_once(':').and_then(|(_, port)| port.parse().ok()).expect("load_or_create checks the address")
    }
}

/// Reads `dir/config.json`, and writes back the missing keys with their defaults. Other keys stay.
/// Returns the configuration and the path of the file; an error message names the file.
pub fn load_or_create(dir: &Path) -> Result<(Config, PathBuf), String> {
    let path = dir.join("config.json");
    let at = |error: &dyn Display| format!("{}: {error}", path.display());
    let stored: Map<String, Value> = match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| at(&e))?,
        Err(e) if e.kind() == ErrorKind::NotFound => Map::new(),
        Err(e) => return Err(at(&e)),
    };
    for old in ["wsPort", "rpcPort"] {
        if stored.contains_key(old) {
            return Err(at(&format!("{old} is now port")));
        }
    }
    let mut filled = stored.clone();
    filled.entry("sclang").or_insert_with(|| DEFAULT_SCLANG.into());
    filled.entry("port").or_insert_with(|| DEFAULT_PORT.into());
    filled.entry("sclangPath").or_insert_with(|| DEFAULT_SCLANG_PATH.into());
    if let Value::Object(lsp) = filled.entry("lsp").or_insert_with(|| Value::Object(Map::new())) {
        lsp.entry("enabled").or_insert(Value::Bool(true));
        lsp.entry("port").or_insert_with(|| DEFAULT_LSP_PORT.into());
    }
    if let Value::Object(stdio) = filled.entry("stdio").or_insert_with(|| Value::Object(Map::new())) {
        stdio.entry("enabled").or_insert(Value::Bool(true));
    }
    let stdio = filled["stdio"].as_object().ok_or_else(|| at(&"stdio must be an object with enabled"))?;
    let stdio = StdioConfig {
        enabled: stdio["enabled"].as_bool().ok_or_else(|| at(&"stdio.enabled must be true or false"))?,
    };
    let lsp = filled["lsp"].as_object().ok_or_else(|| at(&"lsp must be an object with enabled and port"))?;
    let lsp = LspConfig {
        enabled: lsp["enabled"].as_bool().ok_or_else(|| at(&"lsp.enabled must be true or false"))?,
        port: lsp["port"]
            .as_u64()
            .and_then(|port| u16::try_from(port).ok())
            .filter(|port| *port != 0)
            .ok_or_else(|| at(&"lsp.port must be a port number from 1 to 65535"))?,
    };
    let config = Config {
        sclang: filled["sclang"]
            .as_str()
            .filter(|address| is_address(address))
            .ok_or_else(|| at(&"sclang must be \"host:port\""))?
            .to_owned(),
        port: filled["port"]
            .as_u64()
            .and_then(|port| u16::try_from(port).ok())
            .ok_or_else(|| at(&"port must be a port number"))?,
        sclang_path: filled["sclangPath"]
            .as_str()
            .filter(|path| !path.trim().is_empty())
            .ok_or_else(|| at(&"sclangPath must be the path of sclang"))?
            .to_owned(),
        lsp,
        stdio,
    };
    if config.lsp.port == config.port {
        return Err(at(&"lsp.port must differ from port"));
    }
    if filled != stored {
        let text = serde_json::to_string_pretty(&filled).map_err(|e| at(&e))?;
        std::fs::create_dir_all(dir).map_err(|e| at(&e))?;
        std::fs::write(&path, text + "\n").map_err(|e| at(&e))?;
    }
    Ok((config, path))
}

fn is_address(address: &str) -> bool {
    address
        .rsplit_once(':')
        .is_some_and(|(host, port)| !host.is_empty() && port.parse::<u16>().is_ok_and(|port| port > 0))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn empty_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sc-app-config-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn sc_app_dir_is_the_app_directory_unless_it_is_blank() {
        assert_eq!(app_dir_of(Some("/tmp/app".into())), Some(PathBuf::from("/tmp/app")));
        for unset in [None, Some("".into()), Some("  ".into())] {
            assert_eq!(app_dir_of(unset.clone()), None, "{unset:?}");
        }
    }

    #[test]
    fn a_missing_file_is_created_with_the_defaults() {
        let dir = empty_dir("missing");
        let (config, path) = load_or_create(&dir).unwrap();
        assert_eq!((config.sclang.as_str(), config.port), (DEFAULT_SCLANG, DEFAULT_PORT));
        assert_eq!((config.sclang_path.as_str(), config.sclang_port()), (DEFAULT_SCLANG_PATH, 57120));
        assert_eq!(config.lsp, LspConfig { enabled: true, port: DEFAULT_LSP_PORT });
        assert_eq!(config.stdio, StdioConfig { enabled: true });
        assert_eq!(path, dir.join("config.json"));
        assert_eq!(load_or_create(&dir).unwrap().0, config);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn missing_keys_are_written_back_and_other_keys_stay() {
        let dir = empty_dir("partial");
        std::fs::create_dir_all(&dir).unwrap();
        let text = r#"{ "sclangPath": "/opt/sclang", "port": 6000, "theme": "dark", "lsp": { "enabled": false }, "stdio": {} }"#;
        std::fs::write(dir.join("config.json"), text).unwrap();
        let (config, path) = load_or_create(&dir).unwrap();
        assert_eq!((config.sclang.as_str(), config.port), (DEFAULT_SCLANG, 6000));
        assert_eq!(config.sclang_path, "/opt/sclang");
        assert_eq!(config.lsp, LspConfig { enabled: false, port: DEFAULT_LSP_PORT });
        assert_eq!(config.stdio, StdioConfig { enabled: true });
        let stored: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!((&stored["sclang"], &stored["theme"]), (&Value::from(DEFAULT_SCLANG), &Value::from("dark")));
        assert_eq!(stored["lsp"], serde_json::json!({ "enabled": false, "port": DEFAULT_LSP_PORT }));
        assert_eq!(stored["stdio"], serde_json::json!({ "enabled": true }));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_bad_file_gives_an_error_with_the_path() {
        let dir = empty_dir("invalid");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("config.json").display().to_string();
        for (text, problem) in [
            ("{ \"sclang\": ", "EOF"),
            (r#"{ "sclang": "57130" }"#, "sclang must be"),
            (r#"{ "port": 70000 }"#, "port must be"),
            (r#"{ "wsPort": 57131 }"#, "wsPort is now port"),
            (r#"{ "rpcPort": 57131 }"#, "rpcPort is now port"),
            (r#"{ "sclangPath": " " }"#, "sclangPath must be"),
            (r#"{ "lsp": 5 }"#, "lsp must be an object"),
            (r#"{ "lsp": { "enabled": "yes" } }"#, "lsp.enabled must be"),
            (r#"{ "lsp": { "port": 70000 } }"#, "lsp.port must be a port number from 1 to 65535"),
            (r#"{ "lsp": { "port": 0 } }"#, "lsp.port must be a port number from 1 to 65535"),
            (r#"{ "port": 57132 }"#, "lsp.port must differ from port"),
            (r#"{ "stdio": true }"#, "stdio must be an object with enabled"),
            (r#"{ "stdio": { "enabled": 1 } }"#, "stdio.enabled must be true or false"),
        ] {
            std::fs::write(dir.join("config.json"), text).unwrap();
            let error = load_or_create(&dir).unwrap_err();
            assert!(error.starts_with(&file) && error.contains(problem), "{text}: {error}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
