mod bridge;
mod config;
mod sclang;

use std::sync::Mutex;
use std::time::Duration;

use serde_json::json;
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
            let page = match start(app.handle()) {
                Ok(url) => json!({ "url": url }),
                Err(error) => json!({ "error": error }),
            };
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("sc-app")
                .inner_size(1100.0, 750.0)
                .initialization_script(format!("window.__SCLANG_RPC__ = {page};"))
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

/// Reads the configuration, starts sclang, then the bridge. Returns the URL of the WebSocket.
fn start(app: &AppHandle) -> Result<String, String> {
    let dir = match config::dev_dir() {
        Some(dir) => dir,
        None => app.path().app_config_dir().map_err(|e| e.to_string())?,
    };
    let (config, path) = config::load_or_create(&dir)?;
    let sclang = sclang::start(&config.sclang_path, config.sclang_port())?;
    eprintln!("sclang: {} runs on UDP port {}, pid {}", config.sclang_path, config.sclang_port(), sclang.pid());
    *app.state::<SclangProcess>().0.lock().unwrap() = Some(sclang);
    let started = bridge::start(&config.sclang, config.ws_port, |event| eprintln!("bridge: {event}"));
    let bridge = tauri::async_runtime::block_on(started)
        .map_err(|e| format!("cannot start the bridge of {}: {e}", path.display()))?;
    eprintln!(
        "bridge: waiting for a client on ws://127.0.0.1:{}, for sclang at UDP {}, from {}",
        bridge.ws_port,
        config.sclang,
        path.display()
    );
    Ok(format!("ws://127.0.0.1:{}", bridge.ws_port))
}
