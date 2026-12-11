//! The files of the page next to `config.json`: the layout of the panel and the text of the editor.

use std::fmt::Display;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// The files of the store, by the names that the page gives them: the file, and its copy set aside.
const FILES: [(&str, &str, &str); 2] = [
    ("layout", "layout.json", "layout.invalid.json"),
    ("snippet", "snippet.scd", "snippet.invalid.scd"),
];

/// The writes of the process, which give each temporary file a name of its own.
static WRITES: AtomicU64 = AtomicU64::new(0);

/// The file `name` in `dir`, and its copy set aside. Any other name than those of `FILES` is an error.
fn paths(dir: &Path, name: &str) -> Result<(PathBuf, PathBuf), String> {
    FILES
        .iter()
        .find(|(file, _, _)| *file == name)
        .map(|(_, file, aside)| (dir.join(file), dir.join(aside)))
        .ok_or_else(|| format!("{}: {name:?} is not a file of the store", dir.display()))
}

/// The error `error` of the file at `path`.
fn at(path: &Path, error: &dyn Display) -> String {
    format!("{}: {error}", path.display())
}

/// The text of the file `name` in `dir`, or none for a missing file.
pub(crate) fn load(dir: &Path, name: &str) -> Result<Option<String>, String> {
    let (path, _) = paths(dir, name)?;
    match std::fs::read_to_string(&path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(at(&path, &e)),
    }
}

/// Writes `text` to the file `name` in `dir`: to a temporary file with a name of its own, then renames it over the file.
pub(crate) fn save(dir: &Path, name: &str, text: &str) -> Result<(), String> {
    let (path, _) = paths(dir, name)?;
    std::fs::create_dir_all(dir).map_err(|e| at(&path, &e))?;
    let write = WRITES.fetch_add(1, Ordering::Relaxed);
    let temporary = dir.join(format!(".{name}.{}.{write}.tmp", std::process::id()));
    std::fs::write(&temporary, text)
        .and_then(|()| std::fs::rename(&temporary, &path))
        .map_err(|e| {
            // A write that failed may have left the temporary file.
            drop(std::fs::remove_file(&temporary));
            at(&path, &e)
        })
}

/// Renames the file `name` in `dir` to its copy set aside, over an older copy.
pub(crate) fn set_aside(dir: &Path, name: &str) -> Result<(), String> {
    let (path, aside) = paths(dir, name)?;
    std::fs::rename(&path, &aside).map_err(|e| at(&path, &e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::TempDir;

    #[test]
    fn load_gives_none_for_a_missing_file() {
        let dir = TempDir::new("store-missing");
        assert_eq!(load(&dir, "layout").unwrap(), None);
        assert_eq!(load(&dir, "snippet").unwrap(), None);
    }

    #[test]
    fn set_aside_renames_the_file_and_the_next_load_gives_none() {
        let dir = TempDir::new("store-aside");
        save(&dir, "layout", "{ broken").unwrap();
        assert_eq!(load(&dir, "layout").unwrap().as_deref(), Some("{ broken"));
        set_aside(&dir, "layout").unwrap();
        assert_eq!(load(&dir, "layout").unwrap(), None);
        assert_eq!(
            std::fs::read_to_string(dir.join("layout.invalid.json")).unwrap(),
            "{ broken"
        );
    }

    #[test]
    fn refuses_a_file_name_outside_the_store() {
        let root = TempDir::new("store-outside");
        let dir = root.join("config");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(root.join("config.json"), "{}").unwrap();
        assert!(save(&dir, "../config", "overwritten").is_err());
        assert!(set_aside(&dir, "../config").is_err());
        assert!(load(&dir, "../config").is_err());
        assert_eq!(
            std::fs::read_to_string(root.join("config.json")).unwrap(),
            "{}"
        );
    }
}
