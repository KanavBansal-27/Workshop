//! data/settings.json: { "gemini_model": "", "voice": "Sulafat", "theme": "light" }
//! The Gemini key is not in there: it lives alone in `.env` (GEMINI_API_KEY=...), which git ignores.

use crate::paths;
use serde_json::{json, Value};
use std::path::Path;

const KEY_NAME: &str = "GEMINI_API_KEY";

fn file() -> std::path::PathBuf {
    paths::get().data.join("settings.json")
}

fn read(file: &Path) -> Value {
    std::fs::read_to_string(file)
        .ok()
        .and_then(|s| serde_json::from_str(s.trim_start_matches('\u{feff}')).ok())
        .unwrap_or_else(|| json!({}))
}

pub fn get() -> Value {
    read(&file())
}

pub fn set(key: &str, value: Value) -> Value {
    if key == "gemini_key" {
        let _ = save_key(&paths::get().env, value.as_str().unwrap_or(""));
        return get();
    }
    let mut s = get();
    if !s.is_object() {
        s = json!({});
    }
    s[key] = value;
    let _ = std::fs::write(file(), serde_json::to_string_pretty(&s).unwrap_or_default());
    s
}

/// The key saved in `.env`.
pub fn key() -> Option<String> {
    key_in(&std::fs::read_to_string(&paths::get().env).ok()?)
}

/// Settings for the UI: the Gemini key is never sent, only the last 4 characters of a saved one.
pub fn public(mut s: Value) -> Value {
    let shown = key().map(|k| {
        let tail: String = k.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
        format!("…{tail}")
    });
    if !s.is_object() {
        s = json!({});
    }
    s["gemini_key"] = json!(shown.unwrap_or_default());
    s
}

/// Up to 0.4.0 the key was kept in settings.json: move it to `.env`.
pub fn move_key() {
    move_key_between(&file(), &paths::get().env);
}

fn move_key_between(settings: &Path, env: &Path) {
    let mut s = read(settings);
    let Some(old) = s.get("gemini_key").map(|v| v.as_str().unwrap_or("").trim().to_string()) else { return };
    let saved = || std::fs::read_to_string(env).ok().and_then(|t| key_in(&t));
    if !old.is_empty() && saved().is_none() && (save_key(env, &old).is_err() || saved().as_deref() != Some(old.as_str())) {
        return; // it could not be written: never lose the only copy
    }
    if let Some(o) = s.as_object_mut() {
        o.remove("gemini_key");
    }
    let _ = std::fs::write(settings, serde_json::to_string_pretty(&s).unwrap_or_default());
}

fn save_key(env: &Path, key: &str) -> std::io::Result<()> {
    let old = match std::fs::read_to_string(env) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(e), // there, but unreadable: do not write over it
    };
    std::fs::write(env, with_key(&old, key))
}

/// The value of a `GEMINI_API_KEY=...` line, if this is one.
fn key_line(line: &str) -> Option<&str> {
    let l = line.trim_start_matches('\u{feff}').trim();
    let (name, value) = l.strip_prefix("export ").unwrap_or(l).split_once('=')?;
    (name.trim() == KEY_NAME).then(|| value.trim().trim_matches(['"', '\'']).trim())
}

fn key_in(env: &str) -> Option<String> {
    env.lines().filter_map(key_line).last().filter(|k| !k.is_empty()).map(|k| k.to_string())
}

/// The same `.env` text with this key in it; every other line stays.
fn with_key(env: &str, key: &str) -> String {
    let key: String = key.chars().filter(|c| !c.is_whitespace() && !c.is_control()).collect();
    let mut lines: Vec<String> = env.lines().filter(|l| key_line(l).is_none()).map(|l| l.to_string()).collect();
    if !key.is_empty() {
        lines.push(format!("{KEY_NAME}={key}"));
    }
    if lines.is_empty() { String::new() } else { lines.join("\n") + "\n" }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_key_is_read_and_replaced_in_env() {
        assert_eq!(key_in("# mine\r\nexport GEMINI_API_KEY = \"abc\"\r\nOTHER=1\r\n").as_deref(), Some("abc"));
        assert_eq!(key_in("\u{feff}GEMINI_API_KEY=abc").as_deref(), Some("abc"));
        assert_eq!(key_in("#GEMINI_API_KEY=abc\nGEMINI_API_KEY=\n"), None);
        assert_eq!(with_key("# mine\nGEMINI_API_KEY=old\nOTHER=1\n", " new\nX=1 "), "# mine\nOTHER=1\nGEMINI_API_KEY=newX=1\n");
        assert_eq!(with_key("GEMINI_API_KEY=old\n", ""), "");
    }

    #[test]
    fn an_old_key_moves_out_of_settings() {
        let dir = std::env::temp_dir().join(format!("workshop-key-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (settings, env) = (dir.join("settings.json"), dir.join(".env"));
        std::fs::write(&settings, r#"{"gemini_key":"old-key","voice":"Kore"}"#).unwrap();
        move_key_between(&settings, &env);
        assert_eq!(read(&settings), json!({ "voice": "Kore" }));
        assert_eq!(key_in(&std::fs::read_to_string(&env).unwrap()).as_deref(), Some("old-key"));
        // a key already in .env wins
        std::fs::write(&settings, r#"{"gemini_key":"older"}"#).unwrap();
        move_key_between(&settings, &env);
        assert_eq!(read(&settings), json!({}));
        assert_eq!(key_in(&std::fs::read_to_string(&env).unwrap()).as_deref(), Some("old-key"));
        // .env cannot be written (it is a folder): the only copy stays where it was
        std::fs::write(&settings, r#"{"gemini_key":"only"}"#).unwrap();
        move_key_between(&settings, &dir);
        assert_eq!(read(&settings), json!({ "gemini_key": "only" }));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
