//! Tiny local web server (127.0.0.1 only) that serves the runtime, the models and the projects,
//! so every page works in the app's viewer and in any browser, with ES modules and no caching.
//!   /runtime/...   -> runtime folder
//!   /models/...    -> data/models
//!   /diagrams/...  -> data/diagrams
//!   /projects/...  -> data/projects

use crate::paths;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU16, Ordering};

static PORT: AtomicU16 = AtomicU16::new(0);

pub fn port() -> u16 {
    PORT.load(Ordering::Relaxed)
}

pub fn base_url() -> String {
    format!("http://127.0.0.1:{}", port())
}

pub fn start() {
    let mut server = None;
    for p in 47700..47720 {
        if let Ok(s) = tiny_http::Server::http(("127.0.0.1", p)) {
            PORT.store(p, Ordering::Relaxed);
            server = Some(s);
            break;
        }
    }
    let Some(server) = server else {
        eprintln!("workshop: no free port for the local server");
        return;
    };
    std::thread::spawn(move || {
        for req in server.incoming_requests() {
            std::thread::spawn(move || handle(req));
        }
    });
}

fn handle(req: tiny_http::Request) {
    let url = req.url().split(['?', '#']).next().unwrap_or("/").to_string();
    let path = percent_decode(&url);
    let file = resolve(&path);
    let resp = match file {
        // sent straight from disk, never held in memory as a whole
        Some(f) if f.is_file() => match std::fs::File::open(&f) {
            Ok(file) => {
                // three.js and the recordings never change within a version; everything else must always be fresh
                let fixed = url.starts_with("/runtime/vendor/") || (url.starts_with("/runtime/sounds/") && !url.ends_with(".json"));
                // the app window lives on another origin and reads real.json with fetch: allow it, and nobody else
                let app = req.headers().iter().find(|h| h.field.equiv("Origin")).map(|h| h.value.as_str().to_string())
                    .filter(|o| ["http://tauri.localhost", "https://tauri.localhost", "http://localhost:1430"].contains(&o.as_str()));
                let mut resp = tiny_http::Response::from_file(file)
                    .with_header(header("Content-Type", mime(&f)))
                    .with_header(header("Cache-Control", if fixed { "public, max-age=86400" } else { "no-store, max-age=0" }));
                if let Some(o) = app {
                    resp.add_header(header("Access-Control-Allow-Origin", &o));
                    resp.add_header(header("Vary", "Origin"));
                }
                let _ = req.respond(resp);
                return;
            }
            Err(_) => text(500, "read error"),
        },
        _ => text(404, "not found"),
    };
    let _ = req.respond(resp);
}

fn resolve(url: &str) -> Option<PathBuf> {
    let p = paths::get();
    let (base, rest): (PathBuf, &str) = if let Some(r) = url.strip_prefix("/runtime/") {
        (p.runtime.clone(), r)
    } else if let Some(r) = url.strip_prefix("/models/") {
        (p.data.join("models"), r)
    } else if let Some(r) = url.strip_prefix("/circuits/") {
        (p.data.join("circuits"), r)
    } else if let Some(r) = url.strip_prefix("/diagrams/") {
        (p.data.join("diagrams"), r)
    } else if let Some(r) = url.strip_prefix("/projects/") {
        (p.data.join("projects"), r)
    } else {
        return None;
    };
    let rel = Path::new(rest);
    if rel.components().any(|c| !matches!(c, Component::Normal(_))) {
        return None; // no "..", no absolute paths
    }
    let mut full = base.join(rel);
    if rest.is_empty() || rest.ends_with('/') || full.is_dir() {
        full = full.join("index.html");
    }
    Some(full)
}

fn mime(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "wasm" => "application/wasm",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "mp4" => "video/mp4",
        "txt" | "md" => "text/plain; charset=utf-8",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    }
}

fn header(k: &str, v: &str) -> tiny_http::Header {
    tiny_http::Header::from_bytes(k.as_bytes(), v.as_bytes()).unwrap()
}

fn text(code: u16, s: &str) -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    tiny_http::Response::from_string(s).with_status_code(code)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}
