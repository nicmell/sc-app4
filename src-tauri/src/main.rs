//! The binary of the app, which runs the library.

// Without it, a release build on Windows also opens a console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    sc_app_lib::run();
}
