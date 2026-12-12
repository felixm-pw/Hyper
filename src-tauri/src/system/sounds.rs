//! Your own notification sounds: audio files you drop in Hyper's Sounds
//! folder (in its app data) show up in Settings → Notifications. The ones
//! Hyper ships with are part of the front end (src/assets/sounds).

use std::path::PathBuf;
use tauri::{AppHandle, Manager};

const KINDS: [&str; 5] = ["mp3", "ogg", "wav", "m4a", "flac"];

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| format!("No app data folder: {e}"))?.join("Sounds");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't make the Sounds folder: {e}"))?;
    Ok(dir)
}

fn is_sound(name: &str) -> bool {
    name.rsplit_once('.').is_some_and(|(stem, ext)| !stem.is_empty() && KINDS.contains(&ext.to_ascii_lowercase().as_str()))
}

/// The file names in the Sounds folder, sorted.
#[tauri::command]
pub fn list_sounds(app: AppHandle) -> Result<Vec<String>, String> {
    let mut names: Vec<String> = std::fs::read_dir(folder(&app)?)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| is_sound(n))
        .collect();
    names.sort_by_key(|n| n.to_lowercase());
    Ok(names)
}

/// One of them, as bytes. Only a name `list_sounds` gives: nothing outside the folder.
#[tauri::command]
pub fn read_sound(app: AppHandle, name: String) -> Result<tauri::ipc::Response, String> {
    if name.contains(['/', '\\']) || name.contains("..") || !is_sound(&name) {
        return Err("Not a sound file".into());
    }
    let bytes = std::fs::read(folder(&app)?.join(&name)).map_err(|e| format!("Couldn't read {name}: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Opens the Sounds folder in the file manager.
#[tauri::command]
pub fn open_sounds_folder(app: AppHandle) -> Result<(), String> {
    let dir = folder(&app)?;
    tauri_plugin_opener::open_path(dir, None::<&str>).map_err(|e| e.to_string())
}
