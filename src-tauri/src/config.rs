use std::fmt::Display;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const DEFAULT_SCLANG: &str = "/Applications/SuperCollider.app/Contents/MacOS/sclang";

/// Contents of `config.json` in the app configuration directory.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub sclang_path: PathBuf,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            sclang_path: DEFAULT_SCLANG.into(),
        }
    }
}

/// Reads `dir/config.json`, creating it with the default values if it is missing.
/// Returns the configuration and the path of the file; an error message names the file.
pub fn load_or_create(dir: &Path) -> Result<(Config, PathBuf), String> {
    let path = dir.join("config.json");
    let at = |error: &dyn Display| format!("{}: {error}", path.display());
    let config = match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| at(&e))?,
        Err(e) if e.kind() == ErrorKind::NotFound => {
            let config = Config::default();
            let text = serde_json::to_string_pretty(&config).map_err(|e| at(&e))?;
            std::fs::create_dir_all(dir).map_err(|e| at(&e))?;
            std::fs::write(&path, text + "\n").map_err(|e| at(&e))?;
            config
        }
        Err(e) => return Err(at(&e)),
    };
    Ok((config, path))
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
    fn missing_file_is_created_with_the_default_value() {
        let dir = empty_dir("missing");
        let (config, path) = load_or_create(&dir).unwrap();
        assert_eq!(config, Config::default());
        assert_eq!(path, dir.join("config.json"));
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains(&format!("\"sclangPath\": \"{DEFAULT_SCLANG}\"")), "{text}");
        assert_eq!(load_or_create(&dir).unwrap().0, Config::default());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn invalid_json_gives_an_error_with_the_path() {
        let dir = empty_dir("invalid");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("config.json"), "{ \"sclangPath\": ").unwrap();
        let error = load_or_create(&dir).unwrap_err();
        assert!(error.contains(&dir.join("config.json").display().to_string()), "{error}");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
