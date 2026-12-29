//! data/settings.json: { "gemini_key": "", "gemini_model": "", "voice": "Sulafat", "theme": "light" }

use crate::paths;
use serde_json::{json, Value};

fn file() -> std::path::PathBuf {
    paths::get().data.join("settings.json")
}

pub fn get() -> Value {
    std::fs::read_to_string(file())
        .ok()
        .and_then(|s| serde_json::from_str(s.trim_start_matches('\u{feff}')).ok())
        .unwrap_or_else(|| json!({}))
}

pub fn set(key: &str, value: Value) -> Value {
    let mut s = get();
    if !s.is_object() {
        s = json!({});
    }
    s[key] = value;
    let _ = std::fs::write(file(), serde_json::to_string_pretty(&s).unwrap_or_default());
    s
}

/// Settings for the UI: the Gemini key is never sent back, only whether one is saved and its last 4 characters.
pub fn public(mut s: Value) -> Value {
    if let Some(k) = s.get("gemini_key").and_then(|v| v.as_str()).map(|k| k.to_string()) {
        let tail: String = k.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
        s["gemini_key"] = json!(if k.is_empty() { String::new() } else { format!("…{tail}") });
    }
    s
}
