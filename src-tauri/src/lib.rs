mod bridge;
mod config;
mod lsp;
mod plugins;
mod sclang;

use std::sync::Mutex;
use std::time::Duration;

use serde_json::{Value, json};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

/// How long sclang gets to quit its servers and exit when the app stops.
const SCLANG_GRACE: Duration = Duration::from_secs(5);

/// The sclang of the app, while it runs.
#[derive(Default)]
struct SclangProcess(Mutex<Option<sclang::Sclang>>);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(SclangProcess::default())
        .setup(|app| {
            let (bridge, plugins) = match start(app.handle()) {
                Ok((url, plugins)) => (json!({ "url": url }), json!(plugins)),
                Err(error) => (json!({ "error": error }), Value::Null),
            };
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("sc-app")
                .inner_size(1100.0, 750.0)
                .initialization_script(format!("window.__SCLANG_RPC__ = {bridge}; window.__SC_APP_PLUGINS_URL__ = {plugins};"))
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::Exit = event
                && let Some(sclang) = app.state::<SclangProcess>().0.lock().unwrap().take()
                && let Err(e) = sclang.stop(SCLANG_GRACE)
            {
                eprintln!("sclang: cannot stop: {e}");
            }
        });
}

/// Reads the configuration, starts sclang, then the bridge. Returns the URL of the WebSocket and the URL of the list
/// of the plugins, which the bridge serves.
fn start(app: &AppHandle) -> Result<(String, String), String> {
    let (dir, plugins) = match config::dev_app_dir() {
        Some(app_dir) => (app_dir.join("config"), app_dir.join("plugins")),
        None => {
            let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
            let plugins = dir.join("plugins");
            (dir, plugins)
        }
    };
    let (config, path) = config::load_or_create(&dir)?;
    let sclang = sclang::start(&config.sclang_path, config.sclang_port())?;
    eprintln!("sclang: {} runs on UDP port {}, pid {}", config.sclang_path, config.sclang_port(), sclang.pid());
    *app.state::<SclangProcess>().0.lock().unwrap() = Some(sclang);
    let started = bridge::start(&config.sclang, config.ws_port, plugins.clone(), None, |event| eprintln!("bridge: {event}"));
    let bridge = tauri::async_runtime::block_on(started)
        .map_err(|e| format!("cannot start the bridge of {}: {e}", path.display()))?;
    eprintln!(
        "bridge: waiting for a client on ws://127.0.0.1:{}, for sclang at UDP {}, from {}, with the plugins of {}",
        bridge.ws_port,
        config.sclang,
        path.display(),
        plugins.display()
    );
    Ok((format!("ws://127.0.0.1:{}", bridge.ws_port), format!("http://127.0.0.1:{}/plugins/", bridge.ws_port)))
}
