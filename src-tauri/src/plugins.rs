//! The plugins folder of the app: each folder in it holds the library of one plugin. The routes of this module serve
//! the folder to the page under `/plugins/`, on the server of the bridge.

use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use axum::Router;
use axum::extract::{self, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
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

/// The plugins folder, and the list of its plugins as JSON, which `routes` made: a new plugin needs a new start.
struct Folder {
    dir: PathBuf,
    catalog: String,
}

/// The routes of the plugins folder `dir`, for the server of the app, where `base` is the URL of `/plugins/`:
/// `GET /plugins/` answers the list of the plugins, which `routes` makes now, and `GET /plugins/<path>` their files.
pub fn routes(dir: &Path, base: &str) -> Router {
    let folder = Arc::new(Folder { dir: dir.to_path_buf(), catalog: list(dir, base).to_string() });
    Router::new().route("/plugins/", get(plugin_list)).route("/plugins/{*path}", get(plugin_file)).with_state(folder)
}

/// The list of the plugins. The page of the app has another origin, so the answer allows it.
async fn plugin_list(State(folder): State<Arc<Folder>>) -> Response {
    let headers = [
        (header::CONTENT_TYPE, "application/json"),
        (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*"),
        (header::CACHE_CONTROL, "no-cache"),
    ];
    (headers, folder.catalog.clone()).into_response()
}

/// A file of the plugins folder. The page of the app has another origin, so every answer allows it.
async fn plugin_file(State(folder): State<Arc<Folder>>, extract::Path(path): extract::Path<String>) -> Response {
    let cors = (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*");
    let Some(file) = resolve(&folder.dir, &path) else {
        return (StatusCode::NOT_FOUND, [cors]).into_response();
    };
    match tokio::fs::read(&file).await {
        Ok(bytes) => ([(header::CONTENT_TYPE, content_type(&file)), cors, (header::CACHE_CONTROL, "no-cache")], bytes).into_response(),
        Err(_) => (StatusCode::NOT_FOUND, [cors]).into_response(),
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;
    use tokio::time::timeout;

    use super::*;

    const WAIT: Duration = Duration::from_secs(5);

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

    /// A bridge on a free port with the routes of the plugins folder `dir`, and its port. sclang is a UDP port where
    /// nothing listens.
    async fn started(dir: &Path) -> u16 {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let routes = routes(dir, &format!("http://127.0.0.1:{port}/plugins/"));
        let options = sclang_bridge::Options {
            listener,
            sclang: "127.0.0.1:57999".into(),
            sclang_path: "/nowhere/sclang".into(),
            echo: false,
            routes,
            lsp: None,
            files: None,
        };
        sclang_bridge::start(options, |_| {}).await.unwrap();
        port
    }

    /// The whole HTTP answer of the bridge on `port` to a GET of `path`, sent as it is.
    async fn get(port: u16, path: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let request = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut response = String::new();
        timeout(WAIT, stream.read_to_string(&mut response)).await.unwrap().unwrap();
        response
    }

    /// An app directory whose plugins folder holds `example/index.js`, next to a `config.json` that no
    /// answer may hold.
    fn app_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sc-app-bridge-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("plugins/example")).unwrap();
        std::fs::write(dir.join("plugins/example/index.js"), "export default 1;\n").unwrap();
        std::fs::write(dir.join("config.json"), "the configuration").unwrap();
        dir
    }

    #[tokio::test]
    async fn a_file_of_a_plugin_comes_with_its_type_for_any_origin() {
        let dir = app_dir("file");
        let port = started(&dir.join("plugins")).await;
        let response = get(port, "/plugins/example/index.js").await;
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        for header in ["content-type: text/javascript; charset=utf-8", "access-control-allow-origin: *", "cache-control: no-cache"] {
            assert!(response.to_lowercase().contains(header), "{header}: {response}");
        }
        assert!(response.ends_with("\r\n\r\nexport default 1;\n"), "{response}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_file_under_a_linked_plugin_folder_comes_too() {
        let dir = app_dir("link");
        std::fs::create_dir_all(dir.join("lib")).unwrap();
        std::fs::write(dir.join("lib/index.js"), "export default 2;\n").unwrap();
        std::os::unix::fs::symlink(dir.join("lib"), dir.join("plugins/linked")).unwrap();
        let port = started(&dir.join("plugins")).await;
        let response = get(port, "/plugins/linked/index.js").await;
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        assert!(response.ends_with("\r\n\r\nexport default 2;\n"), "{response}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn the_list_of_the_plugins_is_the_one_of_the_start() {
        let dir = app_dir("list");
        std::fs::write(dir.join("plugins/example/manifest.json"), "{}").unwrap();
        let port = started(&dir.join("plugins")).await;
        std::fs::create_dir_all(dir.join("plugins/later")).unwrap();
        std::fs::write(dir.join("plugins/later/manifest.json"), "{}").unwrap();
        let response = get(port, "/plugins/").await;
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        for header in ["content-type: application/json", "access-control-allow-origin: *", "cache-control: no-cache"] {
            assert!(response.to_lowercase().contains(header), "{header}: {response}");
        }
        let list: serde_json::Value = serde_json::from_str(response.split("\r\n\r\n").nth(1).unwrap()).unwrap();
        let url = format!("http://127.0.0.1:{port}/plugins/example/");
        assert_eq!(list, json!([{ "id": "example", "url": url }]));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn a_missing_file_gets_404_that_the_page_can_read() {
        let dir = app_dir("missing");
        let port = started(&dir.join("plugins")).await;
        let response = get(port, "/plugins/example/missing.js").await;
        assert!(response.starts_with("HTTP/1.1 404"), "{response}");
        assert!(response.to_lowercase().contains("access-control-allow-origin: *"), "{response}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn no_path_reaches_a_file_outside_the_plugins_folder() {
        let dir = app_dir("outside");
        let port = started(&dir.join("plugins")).await;
        for path in ["/plugins/../config.json", "/plugins/%2e%2e/config.json", "/plugins/example/%2e%2e/%2e%2e/config.json"] {
            let response = get(port, path).await;
            assert!(response.starts_with("HTTP/1.1 404"), "{path}: {response}");
            assert!(!response.contains("the configuration"), "{path}: {response}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
