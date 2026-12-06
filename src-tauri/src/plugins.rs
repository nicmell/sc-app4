//! The plugins folder of the app: each folder in it holds the library of one plugin, which the server of the app
//! serves to the page under `/plugins/`.

use std::path::{Component, Path, PathBuf};

use serde_json::{Value, json};

/// The plugins of the folder `dir`: one `{ id, url }` per folder with a `manifest.json`, in the order of the ids.
/// `base` is the URL of `/plugins/` on the server of the app. A missing folder holds no plugin.
pub fn list(dir: &Path, base: &str) -> Value {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return json!([]);
    };
    let mut ids: Vec<String> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.path().join("manifest.json").is_file())
        .filter_map(|entry| entry.file_name().into_string().ok())
        .collect();
    ids.sort();
    ids.into_iter().map(|id| json!({ "id": id, "url": format!("{base}{id}/") })).collect()
}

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
    fn the_list_holds_the_folders_with_a_manifest_in_the_order_of_the_ids() {
        let dir = std::env::temp_dir().join(format!("sc-app-plugins-list-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for folder in ["zeta", "alpha", "no-manifest"] {
            std::fs::create_dir_all(dir.join(folder)).unwrap();
        }
        std::fs::write(dir.join("zeta/manifest.json"), "{}").unwrap();
        std::fs::write(dir.join("alpha/manifest.json"), "{}").unwrap();
        std::fs::write(dir.join("loose.json"), "{}").unwrap();
        let base = "http://127.0.0.1:57131/plugins/";
        assert_eq!(
            list(&dir, base),
            json!([
                { "id": "alpha", "url": "http://127.0.0.1:57131/plugins/alpha/" },
                { "id": "zeta", "url": "http://127.0.0.1:57131/plugins/zeta/" },
            ])
        );
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(list(&dir, base), json!([]));
    }

    #[test]
    fn a_plugin_folder_can_be_a_link() {
        let dir = std::env::temp_dir().join(format!("sc-app-plugins-link-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("lib")).unwrap();
        std::fs::create_dir_all(dir.join("plugins")).unwrap();
        std::fs::write(dir.join("lib/manifest.json"), "{}").unwrap();
        std::os::unix::fs::symlink(dir.join("lib"), dir.join("plugins/example")).unwrap();
        let base = "http://127.0.0.1:57131/plugins/";
        assert_eq!(list(&dir.join("plugins"), base), json!([{ "id": "example", "url": "http://127.0.0.1:57131/plugins/example/" }]));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_module_gets_a_javascript_type() {
        assert_eq!(content_type(Path::new("index.js")), "text/javascript; charset=utf-8");
        assert_eq!(content_type(Path::new("manifest.json")), "application/json");
        assert_eq!(content_type(Path::new("main.scd")), "text/plain; charset=utf-8");
        assert_eq!(content_type(Path::new("LICENSE")), "application/octet-stream");
    }
}
