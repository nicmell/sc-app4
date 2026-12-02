mod config;
mod hub;
mod rpc;
mod sclang;

#[cfg(test)]
mod bridge_tests;

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, RunEvent, State};

use hub::{Hub, SclangEvent, Status};
use rpc::RpcError;
use sclang::Sclang;

const RPC_TIMEOUT: Duration = Duration::from_secs(30);

struct AppState {
    hub: Arc<Hub>,
    sclang: Option<Arc<Sclang>>,
}

impl AppState {
    fn sclang(&self) -> Result<&Sclang, String> {
        self.sclang.as_deref().ok_or_else(|| sclang::NOT_RUNNING.to_owned())
    }
}

#[tauri::command]
fn attach(state: State<'_, AppState>, on_event: Channel<SclangEvent>) {
    state.hub.attach(Box::new(move |event| {
        let _ = on_event.send(event);
    }));
}

#[tauri::command]
fn eval_code(state: State<'_, AppState>, code: String) -> Result<(), String> {
    state.sclang()?.eval(&code)
}

#[tauri::command]
fn stop_main(state: State<'_, AppState>) -> Result<(), String> {
    state.sclang()?.stop_main()
}

#[tauri::command]
async fn rpc(state: State<'_, AppState>, method: String, params: Option<Value>) -> Result<Value, RpcError> {
    let sclang = state
        .sclang
        .clone()
        .ok_or_else(|| RpcError::new(rpc::NOT_CONNECTED, sclang::NOT_RUNNING))?;
    tauri::async_runtime::spawn_blocking(move || sclang.rpc(&method, params, RPC_TIMEOUT))
        .await
        .map_err(|e| RpcError::new(-32000, e.to_string()))?
}

fn start_sclang(app: &AppHandle, hub: &Arc<Hub>) -> Result<Sclang, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let (config, config_path) = config::load_or_create(&dir)?;
    Sclang::start(&config.sclang_path, &[Path::new(sclang::IPC_DIR)], hub.clone()).map_err(|e| {
        format!(
            "impossibile avviare {}: {e}. Controlla sclangPath in {}",
            config.sclang_path.display(),
            config_path.display()
        )
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let hub = Arc::new(Hub::default());
            let sclang = start_sclang(app.handle(), &hub)
                .inspect_err(|message| hub.set_status(Status::Failed { message: message.clone() }))
                .ok()
                .map(Arc::new);
            app.manage(AppState { hub, sclang });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![attach, eval_code, stop_main, rpc])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(sclang) = &app.state::<AppState>().sclang {
                    sclang.shutdown(Duration::from_secs(2));
                }
            }
        });
}
