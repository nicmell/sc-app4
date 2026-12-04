use std::ffi::OsString;
use std::fmt::Display;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

pub const DEFAULT_SCLANG: &str = "127.0.0.1:57120";
pub const DEFAULT_WS_PORT: u16 = 57131;
pub const DEFAULT_SCLANG_PATH: &str = "/Applications/SuperCollider.app/Contents/MacOS/sclang";

/// The catalog of the plugins when `config.json` names none: the example plugin, from its dev server in a debug
/// build, from the files of the app in a release build.
pub fn default_plugins() -> Value {
    let manifest = if cfg!(debug_assertions) {
        "http://localhost:3001/mf-manifest.json"
    } else {
        "plugins/example/mf-manifest.json"
    };
    serde_json::json!([{ "id": "example", "manifest": manifest }])
}

/// The configuration directory of a debug build, `SC_APP_DIR/config`. None in a release build, and when `SC_APP_DIR`
/// is missing or blank.
pub fn dev_dir() -> Option<PathBuf> {
    if cfg!(debug_assertions) { config_dir_under(std::env::var_os("SC_APP_DIR")) } else { None }
}

/// `app_dir/config`, unless `app_dir` is missing or blank.
fn config_dir_under(app_dir: Option<OsString>) -> Option<PathBuf> {
    app_dir.filter(|dir| !dir.to_string_lossy().trim().is_empty()).map(|dir| PathBuf::from(dir).join("config"))
}

/// Contents of `config.json` in the app configuration directory: the UDP address of sclang, the
/// port of the WebSocket, the path of sclang and the catalog of the plugins.
#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    pub sclang: String,
    pub ws_port: u16,
    pub sclang_path: String,
    /// Objects with `id` and `manifest`, as the page reads them.
    pub plugins: Value,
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
    let mut filled = stored.clone();
    filled.entry("sclang").or_insert_with(|| DEFAULT_SCLANG.into());
    filled.entry("wsPort").or_insert_with(|| DEFAULT_WS_PORT.into());
    filled.entry("sclangPath").or_insert_with(|| DEFAULT_SCLANG_PATH.into());
    filled.entry("plugins").or_insert_with(default_plugins);
    let config = Config {
        sclang: filled["sclang"]
            .as_str()
            .filter(|address| is_address(address))
            .ok_or_else(|| at(&"sclang must be \"host:port\""))?
            .to_owned(),
        ws_port: filled["wsPort"]
            .as_u64()
            .and_then(|port| u16::try_from(port).ok())
            .ok_or_else(|| at(&"wsPort must be a port number"))?,
        sclang_path: filled["sclangPath"]
            .as_str()
            .filter(|path| !path.trim().is_empty())
            .ok_or_else(|| at(&"sclangPath must be the path of sclang"))?
            .to_owned(),
        plugins: Some(&filled["plugins"])
            .filter(|plugins| is_catalog(plugins))
            .ok_or_else(|| at(&"plugins must be a list of { id, manifest }"))?
            .clone(),
    };
    if filled != stored {
        let text = serde_json::to_string_pretty(&filled).map_err(|e| at(&e))?;
        std::fs::create_dir_all(dir).map_err(|e| at(&e))?;
        std::fs::write(&path, text + "\n").map_err(|e| at(&e))?;
    }
    Ok((config, path))
}

fn is_catalog(plugins: &Value) -> bool {
    plugins.as_array().is_some_and(|entries| {
        entries.iter().all(|entry| ["id", "manifest"].iter().all(|key| entry[key].as_str().is_some_and(|s| !s.is_empty())))
    })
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
    fn sc_app_dir_holds_the_configuration_directory_unless_it_is_blank() {
        assert_eq!(config_dir_under(Some("/tmp/app".into())), Some(PathBuf::from("/tmp/app/config")));
        for unset in [None, Some("".into()), Some("  ".into())] {
            assert_eq!(config_dir_under(unset.clone()), None, "{unset:?}");
        }
    }

    #[test]
    fn a_missing_file_is_created_with_the_defaults() {
        let dir = empty_dir("missing");
        let (config, path) = load_or_create(&dir).unwrap();
        assert_eq!((config.sclang.as_str(), config.ws_port), (DEFAULT_SCLANG, DEFAULT_WS_PORT));
        assert_eq!((config.sclang_path.as_str(), config.sclang_port()), (DEFAULT_SCLANG_PATH, 57120));
        assert_eq!(config.plugins, default_plugins());
        assert_eq!(config.plugins[0]["manifest"], "http://localhost:3001/mf-manifest.json");
        assert_eq!(path, dir.join("config.json"));
        assert_eq!(load_or_create(&dir).unwrap().0, config);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn missing_keys_are_written_back_and_other_keys_stay() {
        let dir = empty_dir("partial");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("config.json"), r#"{ "sclangPath": "/opt/sclang", "wsPort": 6000, "theme": "dark" }"#).unwrap();
        let (config, path) = load_or_create(&dir).unwrap();
        assert_eq!((config.sclang.as_str(), config.ws_port), (DEFAULT_SCLANG, 6000));
        assert_eq!(config.sclang_path, "/opt/sclang");
        let stored: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!((&stored["sclang"], &stored["theme"]), (&Value::from(DEFAULT_SCLANG), &Value::from("dark")));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_catalog_entry_of_an_older_file_with_remote_still_loads() {
        let dir = empty_dir("remote");
        std::fs::create_dir_all(&dir).unwrap();
        let entry = r#"{ "id": "example", "remote": "sc_app_example", "manifest": "plugins/example/mf-manifest.json" }"#;
        std::fs::write(dir.join("config.json"), format!(r#"{{ "plugins": [{entry}] }}"#)).unwrap();
        let (config, _) = load_or_create(&dir).unwrap();
        assert_eq!(config.plugins[0]["manifest"], "plugins/example/mf-manifest.json");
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
            (r#"{ "wsPort": 70000 }"#, "wsPort must be"),
            (r#"{ "sclangPath": " " }"#, "sclangPath must be"),
            (r#"{ "plugins": {} }"#, "plugins must be"),
            (r#"{ "plugins": [{ "id": "example" }] }"#, "plugins must be"),
        ] {
            std::fs::write(dir.join("config.json"), text).unwrap();
            let error = load_or_create(&dir).unwrap_err();
            assert!(error.starts_with(&file) && error.contains(problem), "{text}: {error}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
