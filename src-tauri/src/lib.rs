mod config;
mod hub;
mod lsp;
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
use lsp::{Lsp, LspBridge};
use rpc::RpcError;
use sclang::Sclang;

const RPC_TIMEOUT: Duration = Duration::from_secs(30);

struct AppState {
    hub: Arc<Hub>,
    sclang: Option<Arc<Sclang>>,
    lsp: Arc<Lsp>,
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

#[tauri::command]
fn lsp_attach(state: State<'_, AppState>, on_message: Channel<Value>) {
    state.lsp.attach(Box::new(move |message| {
        let _ = on_message.send(message);
    }));
}

#[tauri::command]
fn lsp_send(state: State<'_, AppState>, message: Value) {
    state.lsp.send(message);
}

/// Text of a class file, for the editor's view of a definition.
#[tauri::command]
fn read_source(path: String) -> Result<String, String> {
    let file = Path::new(&path);
    if !file.is_absolute() || file.extension().is_none_or(|extension| extension != "sc") {
        return Err(format!("{path}: l'editor legge solo file .sc con un percorso assoluto"));
    }
    std::fs::read_to_string(file).map_err(|e| format!("{path}: {e}"))
}

fn start_sclang(app: &AppHandle, hub: &Arc<Hub>) -> Result<Sclang, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let (config, config_path) = config::load_or_create(&dir)?;
    Sclang::start(&config.sclang_path, &[], None, hub.clone()).map_err(|e| {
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
            let bridge: Arc<dyn LspBridge> = match &sclang {
                Some(sclang) => sclang.clone(),
                None => Arc::new(lsp::Unavailable),
            };
            let lsp = Lsp::new(bridge);
            let session = Arc::downgrade(&lsp);
            hub.set_lsp_handler(Box::new(move |params| {
                if let Some(lsp) = session.upgrade() {
                    lsp.from_server(params);
                }
            }));
            app.manage(AppState { hub, sclang, lsp });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![attach, eval_code, stop_main, rpc, lsp_attach, lsp_send, read_source])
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
