//! What the tests of the crate share.

use std::ops::Deref;
use std::path::{Path, PathBuf};

/// The folder `sc-app-<name>-<pid>` in the temporary folder of the system, empty at its creation. Its drop removes it,
/// also when the test fails.
pub(crate) struct TempDir(PathBuf);

impl TempDir {
    pub(crate) fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("sc-app-{name}-{}", std::process::id()));
        // A run that crashed with the same pid may have left the folder.
        drop(std::fs::remove_dir_all(&path));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}

impl Deref for TempDir {
    type Target = Path;

    fn deref(&self) -> &Path {
        &self.0
    }
}

impl AsRef<Path> for TempDir {
    fn as_ref(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        // A test may have removed the folder itself.
        drop(std::fs::remove_dir_all(&self.0));
    }
}
