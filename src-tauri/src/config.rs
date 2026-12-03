use std::fmt::Display;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

pub const DEFAULT_SCLANG: &str = "127.0.0.1:57120";

/// The default of `sclang` while sclang connected to the bridge over TCP. Loading replaces it.
pub const TCP_DEFAULT_SCLANG: &str = "127.0.0.1:57130";
pub const DEFAULT_WS_PORT: u16 = 57131;

/// Contents of `config.json` in the app configuration directory: the UDP address of sclang, the
/// port of the WebSocket and the token of the page.
#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    pub sclang: String,
    pub ws_port: u16,
    pub token: String,
}

/// Reads `dir/config.json`, and writes back the missing keys with their defaults and a random
/// token. Other keys stay, and `TCP_DEFAULT_SCLANG` becomes `DEFAULT_SCLANG`. Returns the
/// configuration and the path of the file; an error message names the file.
pub fn load_or_create(dir: &Path) -> Result<(Config, PathBuf), String> {
    let path = dir.join("config.json");
    let at = |error: &dyn Display| format!("{}: {error}", path.display());
    let stored: Map<String, Value> = match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| at(&e))?,
        Err(e) if e.kind() == ErrorKind::NotFound => Map::new(),
        Err(e) => return Err(at(&e)),
    };
    let mut filled = stored.clone();
    if filled.get("sclang").is_none_or(|sclang| sclang == TCP_DEFAULT_SCLANG) {
        filled.insert("sclang".into(), DEFAULT_SCLANG.into());
    }
    filled.entry("wsPort").or_insert_with(|| DEFAULT_WS_PORT.into());
    if !filled.contains_key("token") {
        filled.insert("token".into(), random_token().map_err(|e| at(&e))?.into());
    }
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
        token: filled["token"]
            .as_str()
            .filter(|token| !token.is_empty())
            .ok_or_else(|| at(&"token must be a string"))?
            .to_owned(),
    };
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

fn random_token() -> Result<String, getrandom::Error> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes)?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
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
    fn a_missing_file_is_created_with_the_defaults_and_a_random_token() {
        let dir = empty_dir("missing");
        let (config, path) = load_or_create(&dir).unwrap();
        assert_eq!((config.sclang.as_str(), config.ws_port), (DEFAULT_SCLANG, DEFAULT_WS_PORT));
        assert!(config.token.len() == 32 && config.token.chars().all(|c| c.is_ascii_hexdigit()), "{}", config.token);
        assert_eq!(path, dir.join("config.json"));
        assert_eq!(load_or_create(&dir).unwrap().0, config);
        let other = empty_dir("other");
        assert_ne!(load_or_create(&other).unwrap().0.token, config.token);
        std::fs::remove_dir_all(&dir).unwrap();
        std::fs::remove_dir_all(&other).unwrap();
    }

    #[test]
    fn missing_keys_are_written_back_and_other_keys_stay() {
        let dir = empty_dir("partial");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("config.json"), r#"{ "sclangPath": "/opt/sclang", "wsPort": 6000 }"#).unwrap();
        let (config, path) = load_or_create(&dir).unwrap();
        assert_eq!((config.sclang.as_str(), config.ws_port), (DEFAULT_SCLANG, 6000));
        let stored: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(stored["sclangPath"], "/opt/sclang");
        assert_eq!(stored["token"], config.token.as_str());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_tcp_default_of_sclang_becomes_the_udp_default_and_another_address_stays() {
        let dir = empty_dir("tcp");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("config.json");
        std::fs::write(&file, format!(r#"{{ "sclang": "{TCP_DEFAULT_SCLANG}", "wsPort": 4000, "token": "t" }}"#)).unwrap();
        assert_eq!(load_or_create(&dir).unwrap().0.sclang, DEFAULT_SCLANG);
        let stored: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(stored["sclang"], DEFAULT_SCLANG);
        std::fs::write(&file, r#"{ "sclang": "127.0.0.1:57999", "wsPort": 4000, "token": "t" }"#).unwrap();
        assert_eq!(load_or_create(&dir).unwrap().0.sclang, "127.0.0.1:57999");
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
            (r#"{ "token": "" }"#, "token must be"),
        ] {
            std::fs::write(dir.join("config.json"), text).unwrap();
            let error = load_or_create(&dir).unwrap_err();
            assert!(error.starts_with(&file) && error.contains(problem), "{text}: {error}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
