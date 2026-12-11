//! The Tauri app: the bridge between the page and sclang, the plugins folder, and sclang as a child process.

mod bridge;
mod config;
mod plugins;
mod sclang;
mod store;
#[cfg(test)]
mod test_support;

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde_json::{Value, json};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder};

/// How long sclang gets to quit its servers and exit, when the app stops or starts a new sclang.
const SCLANG_GRACE: Duration = Duration::from_secs(5);

/// The configuration, its folder, the plugins folder and the ids of its plugins at the start of the app, or the error
/// of that start.
struct Settings(Result<(config::Config, PathBuf, PathBuf, Vec<String>), String>);

impl Settings {
    /// The folder of the configuration, which holds the files of the store.
    fn dir(&self) -> Result<&Path, String> {
        self.0
            .as_ref()
            .map(|(_, dir, _, _)| dir.as_path())
            .map_err(Clone::clone)
    }
}

/// The sclang of the app, while it runs. `start_sclang` holds `starting` until it returns, so two calls never start
/// two sclang.
#[derive(Default)]
struct SclangProcess {
    running: Mutex<Option<sclang::Sclang>>,
    starting: tokio::sync::Mutex<()>,
}

/// Locks `mutex`, also after a panic of another holder: no value behind a mutex of the app can be left half written.
pub(crate) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Runs the app: the bridge, the window of the page, and the command that starts sclang.
///
/// # Panics
///
/// When Tauri cannot build the app.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(SclangProcess::default())
        .invoke_handler(tauri::generate_handler![
            start_sclang,
            load_store,
            save_store,
            set_store_aside
        ])
        .setup(|app| {
            let (bridge, plugins, settings) = match start(app.handle()) {
                Ok((config, dir, plugins, url, list)) => {
                    // The ids of the bridge, which the page loads: the bridge lists the folder at its start too.
                    let ids = plugins::ids(&plugins);
                    (
                        json!({ "url": url }),
                        json!(list),
                        Settings(Ok((config, dir, plugins, ids))),
                    )
                }
                Err(error) => (json!({ "error": error }), Value::Null, Settings(Err(error))),
            };
            app.manage(settings);
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("sc-app")
                .inner_size(1100.0, 750.0)
                .initialization_script(format!(
                    "window.__SCLANG_RPC__ = {bridge}; window.__SC_APP_PLUGINS_URL__ = {plugins};"
                ))
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(event, RunEvent::Exit)
                && let Some(sclang) = lock(&app.state::<SclangProcess>().running).take()
                && let Err(e) = sclang.stop(SCLANG_GRACE)
            {
                eprintln!("sclang: cannot stop: {e}");
            }
        });
}

/// Reads the configuration, then starts the bridge, which serves the plugins folder before sclang runs. Returns the
/// configuration, its folder, the plugins folder, the URL of the WebSocket and the URL of the list of the plugins.
fn start(app: &AppHandle) -> Result<(config::Config, PathBuf, PathBuf, String, String), String> {
    let (dir, plugins) = if let Some(app_dir) = config::dev_app_dir() {
        (app_dir.join("config"), app_dir.join("plugins"))
    } else {
        let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
        let plugins = dir.join("plugins");
        (dir, plugins)
    };
    let (config, path) = config::load_or_create(&dir)?;
    let started = bridge::start(&config.sclang, config.ws_port, plugins.clone(), |event| {
        eprintln!("bridge: {event}");
    });
    let bridge = tauri::async_runtime::block_on(started)
        .map_err(|e| format!("cannot start the bridge of {}: {e}", path.display()))?;
    eprintln!(
        "bridge: waiting for a client on ws://127.0.0.1:{}, for sclang at UDP {}, from {}, with the plugins of {}",
        bridge.ws_port,
        config.sclang,
        path.display(),
        plugins.display()
    );
    let url = format!("ws://127.0.0.1:{}", bridge.ws_port);
    let list = format!("http://127.0.0.1:{}/plugins/", bridge.ws_port);
    Ok((config, dir, plugins, url, list))
}

/// Stops the sclang of the app if it runs, then starts sclang with the include paths of the plugins that the app listed
/// at its start. The chunks of its stdout and stderr, then its exit, go to `on_event`. Answers its pid, its include
/// paths and the problems of the manifests.
#[tauri::command]
async fn start_sclang(
    on_event: Channel<Value>,
    settings: State<'_, Settings>,
    process: State<'_, SclangProcess>,
) -> Result<Value, String> {
    let (config, _, plugins, ids) = settings.0.clone()?;
    let _one_at_a_time = process.starting.lock().await;
    let previous = lock(&process.running).take();
    if let Some(previous) = previous {
        tauri::async_runtime::spawn_blocking(move || previous.stop(SCLANG_GRACE))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| format!("cannot stop the sclang that runs: {e}"))?;
    }
    let (include_paths, problems) = plugins::include_paths(&plugins, &ids);
    let output = on_event.clone();
    let sclang = sclang::start(
        &config.sclang_path,
        config.sclang_port(),
        &include_paths,
        move |stream, bytes| {
            // A page that reloaded closed its channel: the output of sclang still goes to the output of the app.
            drop(
                output.send(json!({ "event": "output", "stream": stream.name(), "bytes": bytes })),
            );
        },
        move |code| {
            // A page that reloaded closed its channel: the next page starts its own sclang.
            drop(on_event.send(json!({ "event": "exit", "code": code })));
        },
    )?;
    let pid = sclang.pid();
    eprintln!(
        "sclang: {} runs on UDP port {}, pid {pid}, with the include paths {include_paths:?}",
        config.sclang_path,
        config.sclang_port()
    );
    *lock(&process.running) = Some(sclang);
    Ok(json!({ "pid": pid, "includePaths": include_paths, "problems": problems }))
}

/// The text of the file `file` of the store, `layout` or `snippet`, or none for a missing file.
#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "a command of Tauri takes its state by value"
)]
fn load_store(file: &str, settings: State<'_, Settings>) -> Result<Option<String>, String> {
    store::load(settings.dir()?, file)
}

/// Writes `text` to the file `file` of the store.
#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "a command of Tauri takes its state by value"
)]
fn save_store(file: &str, text: &str, settings: State<'_, Settings>) -> Result<(), String> {
    store::save(settings.dir()?, file, text)
}

/// Renames the file `file` of the store to its copy set aside, such as `layout.invalid.json`.
#[tauri::command]
#[expect(
    clippy::needless_pass_by_value,
    reason = "a command of Tauri takes its state by value"
)]
fn set_store_aside(file: &str, settings: State<'_, Settings>) -> Result<(), String> {
    store::set_aside(settings.dir()?, file)
}
