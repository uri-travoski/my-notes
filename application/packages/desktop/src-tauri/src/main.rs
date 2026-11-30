// Prevents additional console window on Windows in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    mynotes_lib::portable::configure_from_current_exe();
    mynotes_lib::run()
}
