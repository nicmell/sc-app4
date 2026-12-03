mod bridge;
mod config;

use serde_json::json;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let page = match start_bridge(app.handle()) {
                Ok((url, token)) => json!({ "url": url, "token": token }),
                Err(error) => json!({ "error": error }),
            };
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("sc-app")
                .inner_size(1100.0, 750.0)
                .initialization_script(format!("window.__SCLANG_RPC__ = {page};"))
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// Reads the configuration and starts the bridge. Returns the URL of its WebSocket and the token.
fn start_bridge(app: &AppHandle) -> Result<(String, String), String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let (config, path) = config::load_or_create(&dir)?;
    let started = bridge::start(&config.sclang, config.ws_port, config.token.clone(), |event| eprintln!("bridge: {event}"));
    let bridge = tauri::async_runtime::block_on(started)
        .map_err(|e| format!("cannot start the bridge of {}: {e}", path.display()))?;
    eprintln!(
        "bridge: waiting for sclang on port {} and for a client on ws://127.0.0.1:{}, from {}",
        bridge.sclang_port,
        bridge.ws_port,
        path.display()
    );
    Ok((format!("ws://127.0.0.1:{}", bridge.ws_port), config.token))
}
