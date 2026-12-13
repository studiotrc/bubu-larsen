// Évite la console supplémentaire sous Windows en release (sans effet sur macOS).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    underground_studio_lib::run()
}
