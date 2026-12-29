mod engine;
mod gemini;
mod library;
mod paths;
mod server;
mod settings;
mod shell;

use serde_json::{json, Value};
use tauri::Manager;

#[tauri::command]
fn bootstrap() -> Value {
    let p = paths::get();
    json!({
        "base": server::base_url(),
        "data": p.data,
        "runtime": p.runtime,
        "settings": settings::public(settings::get()),
        "hasKey": gemini::key().is_some(),
        "running": engine::running(),
    })
}

#[tauri::command]
async fn engine_status() -> Value {
    tauri::async_runtime::spawn_blocking(gemini::status).await.unwrap_or(json!({ "ok": false, "message": "check failed" }))
}

/// Narration with Gemini's natural voice, cached per item. Returns a URL path on the local server.
#[tauri::command]
async fn speak(kind: String, slug: String, text: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || engine::speak(&kind, &slug, &text)).await.map_err(|e| e.to_string())?
}

/// Narration for all stages of a tour, spoken in one take. One URL path per text.
#[tauri::command]
async fn speak_set(kind: String, slug: String, texts: Vec<String>) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || engine::speak_set(&kind, &slug, &texts)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn voice_sample(voice: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || engine::voice_sample(&voice)).await.map_err(|e| e.to_string())?
}

/// Voice typing: recorded audio (base64) -> text.
#[tauri::command]
async fn transcribe(audio: String, mime: String) -> Result<String, String> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD.decode(audio.as_bytes()).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || gemini::transcribe(&bytes, &mime).map_err(|e| e.to_string())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn list_items(kind: String) -> Vec<Value> {
    library::list(&kind)
}

#[tauri::command]
fn get_item(kind: String, slug: String) -> Option<Value> {
    let dir = paths::item_dir(&kind, &slug)?;
    let mut m = library::read_meta(&dir)?;
    m["slug"] = json!(slug);
    m["kind"] = json!(kind);
    Some(m)
}

#[tauri::command]
fn start_job(app: tauri::AppHandle, req: engine::JobReq) -> Result<Value, String> {
    engine::start(app, req)
}

#[tauri::command]
fn cancel_job(id: String) -> bool {
    engine::cancel(&id)
}

#[tauri::command]
fn delete_item(kind: String, slug: String) -> Result<(), String> {
    library::trash(&kind, &slug)
}

#[tauri::command]
fn save_thumb(kind: String, slug: String, data: String) -> Result<(), String> {
    library::save_thumb(&kind, &slug, &data)
}

#[tauri::command]
fn set_setting(key: String, value: Value) -> Value {
    let value = if key == "gemini_key" { json!(value.as_str().unwrap_or("").trim()) } else { value };
    settings::public(settings::set(&key, value))
}

/// Opens a folder in Explorer or a URL in the default browser. Only our own folders and our local server.
#[tauri::command]
fn open_path(kind: Option<String>, slug: Option<String>, url: Option<String>) -> Result<(), String> {
    let target = if let Some(u) = url {
        const OK: &[&str] = &["https://aistudio.google.com/", "https://commons.wikimedia.org/"];
        if !u.starts_with(&format!("{}/", server::base_url())) && !OK.iter().any(|p| u.starts_with(p)) {
            return Err("only local Workshop pages, Google AI Studio and Wikimedia Commons can be opened".into());
        }
        u
    } else {
        let dir = match (kind, slug) {
            (Some(k), Some(s)) => paths::item_dir(&k, &s).ok_or("bad name")?,
            _ => paths::get().data.clone(),
        };
        dir.to_string_lossy().to_string()
    };
    std::process::Command::new("explorer.exe").arg(target).spawn().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            paths::init(app.path().resource_dir().ok());
            if std::env::var_os("WORKSHOP_DEVTOOLS").is_some() {
                if let Some(w) = app.get_webview_window("main") { w.open_devtools(); }
            }
            paths::ensure_dirs();
            library::settle();
            server::start();
            shell::start_menu();
            Ok(())
        })
        .on_window_event(|window, event| {
            use std::sync::atomic::{AtomicBool, Ordering};
            static RESTING: AtomicBool = AtomicBool::new(false);
            if matches!(event, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_)) {
                let min = window.is_minimized().unwrap_or(false);
                if RESTING.swap(min, Ordering::Relaxed) != min { shell::rest(window, min); }
            }
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap, engine_status, speak, speak_set, voice_sample, transcribe, list_items, get_item, start_job, cancel_job, delete_item, save_thumb, set_setting, open_path
        ])
        .run(tauri::generate_context!())
        .expect("error while running Workshop");
}
