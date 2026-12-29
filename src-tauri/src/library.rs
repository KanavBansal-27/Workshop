//! The library: one folder per model or project, each with a meta.json.
//!   data/models/<slug>/   index.html (from runtime/page.html), model.js, meta.json, thumb.jpg
//!   data/diagrams/<slug>/ index.html (from runtime/diagram/page.html), diagram.js, meta.json, thumb.jpg
//!   data/projects/<slug>/ whatever Gemini built (index.html entry), meta.json, thumb.jpg
//! Deleting moves the folder to data/trash, so nothing is lost by a misclick.

use crate::paths;
use serde_json::{json, Value};
use std::path::Path;

pub fn read_meta(dir: &Path) -> Option<Value> {
    let text = std::fs::read_to_string(dir.join("meta.json")).ok()?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
}

pub fn write_meta(dir: &Path, meta: &Value) {
    let _ = std::fs::write(dir.join("meta.json"), serde_json::to_string_pretty(meta).unwrap_or_default());
}

/// Merge `patch` into the item's meta.json and stamp `updated`.
pub fn patch_meta(dir: &Path, patch: Value) -> Value {
    let mut meta = read_meta(dir).unwrap_or_else(|| json!({}));
    if let (Some(m), Some(p)) = (meta.as_object_mut(), patch.as_object()) {
        for (k, v) in p {
            m.insert(k.clone(), v.clone());
        }
        m.insert("updated".into(), json!(chrono::Utc::now().to_rfc3339()));
    }
    write_meta(dir, &meta);
    meta
}

/// Called once at start: nothing can be building yet, so anything still marked "building" was cut off when the app closed.
pub fn settle() {
    for kind in paths::KINDS {
        for m in list(kind) {
            if m["status"] == "building" {
                let ok = m["hasEntry"].as_bool().unwrap_or(false);
                if let Some(dir) = m["slug"].as_str().and_then(|s| paths::item_dir(kind, s)) {
                    patch_meta(&dir, json!({ "status": if ok { "ready" } else { "failed" }, "problems": if ok { "" } else { "The build was cut off because Workshop was closed." } }));
                }
            }
        }
    }
}

pub fn list(kind: &str) -> Vec<Value> {
    let dir = paths::kind_dir(kind);
    let mut out = vec![];
    let Ok(rd) = std::fs::read_dir(&dir) else { return out };
    for e in rd.flatten() {
        let p = e.path();
        let slug = e.file_name().to_string_lossy().to_string();
        if !p.is_dir() || slug.starts_with('_') {
            continue;
        }
        let mut meta = read_meta(&p).unwrap_or_else(|| json!({ "title": slug, "status": "ready" }));
        if let Some(m) = meta.as_object_mut() {
            m.insert("slug".into(), json!(slug));
            m.insert("kind".into(), json!(kind));
            m.insert("hasThumb".into(), json!(p.join("thumb.jpg").is_file()));
            m.insert("hasReal".into(), json!(p.join("real").join("real.json").is_file()));
            m.insert("hasEntry".into(), json!(p.join(paths::entry_file(kind)).is_file()));
        }
        out.push(meta);
    }
    out.sort_by(|a, b| {
        let ka = a["updated"].as_str().or(a["created"].as_str()).unwrap_or("");
        let kb = b["updated"].as_str().or(b["created"].as_str()).unwrap_or("");
        kb.cmp(ka)
    });
    out
}

pub fn trash(kind: &str, slug: &str) -> Result<(), String> {
    let dir = paths::item_dir(kind, slug).ok_or("bad name")?;
    if !dir.is_dir() {
        return Err("not found".into());
    }
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let to = paths::get().data.join("trash").join(format!("{kind}-{slug}-{stamp}"));
    std::fs::rename(&dir, &to).map_err(|e| e.to_string())
}

pub fn save_thumb(kind: &str, slug: &str, data_url: &str) -> Result<(), String> {
    use base64::Engine;
    let dir = paths::item_dir(kind, slug).ok_or("bad name")?;
    let b64 = data_url.split_once(',').map(|x| x.1).ok_or("not a data url")?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("thumb.jpg"), bytes).map_err(|e| e.to_string())
}

/// The title from model.js or diagram.js (`title: '...'`), tags stripped.
pub fn title_from_js(dir: &Path, kind: &str) -> Option<String> {
    let src = std::fs::read_to_string(dir.join(paths::entry_file(kind))).ok()?;
    let re = regex::Regex::new(r#"(?m)^\s*title:\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|`([^`]*)`)"#).ok()?;
    let c = re.captures(&src)?;
    let raw = c.get(1).or(c.get(2)).or(c.get(3))?.as_str().to_string();
    Some(strip_tags(&raw))
}

/// A project's title from its index.html <title>.
pub fn title_from_html(dir: &Path) -> Option<String> {
    let src = std::fs::read_to_string(dir.join("index.html")).ok()?;
    let re = regex::Regex::new(r"(?is)<title>(.*?)</title>").ok()?;
    let t = strip_tags(re.captures(&src)?.get(1)?.as_str()).trim().to_string();
    (!t.is_empty()).then_some(t)
}

fn strip_tags(s: &str) -> String {
    regex::Regex::new(r"<[^>]+>").unwrap().replace_all(s, "").replace("\\'", "'").trim().to_string()
}
