// Coquille native minimale : toute la logique musicale et le stockage (IndexedDB) vivent dans l'interface web
// partagée avec la PWA Android. Les deux plugins servent uniquement à enregistrer les sauvegardes .zip sur le disque.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .run(tauri::generate_context!())
        .expect("erreur au lancement de BUBU LARSEN");
}
