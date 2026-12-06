//! The plugins folder of the app: each folder in it holds the library of one plugin, which the server of the app
//! serves to the page under `/plugins/`.

use std::path::{Component, Path, PathBuf};

/// The file of `path`, a path under `/plugins/`, in the plugins folder `dir`. None when a component of `path` is
/// not a plain name, such as `..` or a root, and for an empty path.
pub fn resolve(dir: &Path, path: &str) -> Option<PathBuf> {
    let path = Path::new(path);
    let mut components = path.components().peekable();
    components.peek()?;
    components.all(|component| matches!(component, Component::Normal(_))).then(|| dir.join(path))
}

/// The media type of a file of a plugin, from its extension.
pub fn content_type(file: &Path) -> &'static str {
    match file.extension().and_then(|extension| extension.to_str()) {
        // WebKit refuses a module script without a JavaScript type.
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("json" | "map") => "application/json",
        Some("css") => "text/css; charset=utf-8",
        Some("html") => "text/html; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("wasm") => "application/wasm",
        Some("txt" | "scd") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_of_plain_names_resolves_under_the_folder() {
        let dir = Path::new("/app/plugins");
        assert_eq!(resolve(dir, "example/index.js"), Some(PathBuf::from("/app/plugins/example/index.js")));
        assert_eq!(resolve(dir, "example//index.js"), Some(PathBuf::from("/app/plugins/example/index.js")));
    }

    #[test]
    fn a_path_that_leaves_the_folder_does_not_resolve() {
        let dir = Path::new("/app/plugins");
        for path in ["../config/config.json", "example/../../x", "/etc/passwd", "./example/index.js", ""] {
            assert_eq!(resolve(dir, path), None, "{path}");
        }
    }

    #[test]
    fn a_module_gets_a_javascript_type() {
        assert_eq!(content_type(Path::new("index.js")), "text/javascript; charset=utf-8");
        assert_eq!(content_type(Path::new("manifest.json")), "application/json");
        assert_eq!(content_type(Path::new("main.scd")), "text/plain; charset=utf-8");
        assert_eq!(content_type(Path::new("LICENSE")), "application/octet-stream");
    }
}
