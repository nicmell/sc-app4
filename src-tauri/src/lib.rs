mod commands;
mod config;
mod hub;
mod lsp;
mod rpc;
mod sclang;
mod sync;

#[cfg(test)]
mod bridge_tests;

use tauri::{Manager, RunEvent};

use commands::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(AppState::start(app.handle()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::attach,
            commands::eval_code,
            commands::stop_main,
            commands::rpc,
            commands::lsp_attach,
            commands::lsp_send,
            commands::read_source,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<AppState>().shutdown();
            }
        });
}
