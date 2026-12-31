//! Where things live.
//! Dev / portable: walk up from the exe to the folder that holds `runtime/studio.js`;
//! runtime = <root>/runtime, data = <root>/data.
//! Installed: runtime = the bundled resource folder, data = Documents\Workshop.
//! `.env` (the Gemini key) sits in the project root, or in Documents\Workshop when installed. The local server
//! serves neither folder, only the ones inside them.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub struct Paths {
    pub runtime: PathBuf,
    pub data: PathBuf,
    pub env: PathBuf,
}

static PATHS: OnceLock<Paths> = OnceLock::new();

pub fn init(resource_dir: Option<PathBuf>) -> &'static Paths {
    PATHS.get_or_init(|| {
        if let Ok(exe) = std::env::current_exe() {
            // the source checkout (runtime/ + src-tauri/); the release build also copies runtime/ next to
            // the exe as a bundle resource, which must not be mistaken for the project root
            for dir in exe.ancestors().skip(1) {
                if dir.join("runtime").join("studio.js").is_file() && dir.join("src-tauri").is_dir() {
                    return Paths { runtime: dir.join("runtime"), data: dir.join("data"), env: dir.join(".env") };
                }
            }
        }
        let runtime = resource_dir
            .map(|r| r.join("runtime"))
            .filter(|r| r.join("studio.js").is_file())
            .unwrap_or_else(|| PathBuf::from("runtime"));
        let data = dirs::document_dir().unwrap_or_else(|| PathBuf::from(".")).join("Workshop");
        let env = data.join(".env");
        Paths { runtime, data, env }
    })
}

pub fn get() -> &'static Paths {
    PATHS.get().expect("paths::init not called")
}

pub fn kind_dir(kind: &str) -> PathBuf {
    get().data.join(kind_folder(kind))
}

/// Every kind of item the library holds.
pub const KINDS: [&str; 4] = ["model", "diagram", "circuit", "project"];

/// Folder name (and URL prefix) for a kind: model -> models, diagram -> diagrams, circuit -> circuits, project -> projects.
pub fn kind_folder(kind: &str) -> &'static str {
    match kind { "project" => "projects", "circuit" => "circuits", "diagram" => "diagrams", _ => "models" }
}

/// The file that makes an item: without it there is nothing to show.
pub fn entry_file(kind: &str) -> &'static str {
    match kind { "project" => "index.html", "circuit" => "circuit.json", "diagram" => "diagram.js", _ => "model.js" }
}

pub fn item_dir(kind: &str, slug: &str) -> Option<PathBuf> {
    if !valid_slug(slug) {
        return None;
    }
    Some(kind_dir(kind).join(slug))
}

pub fn valid_slug(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// A short folder name from a request: "how does a mechanical keyboard work" -> "mechanical-keyboard".
pub fn slug_for(kind: &str, prompt: &str) -> String {
    const STOP: &[&str] = &[
        "how", "does", "do", "a", "an", "the", "work", "works", "working", "show", "me", "explain", "of", "in", "inside",
        "what", "is", "make", "build", "create", "for", "my", "with", "and", "to", "it", "that", "please", "can", "you",
        "i", "want", "3d", "model", "interactive", "page", "app", "website", "simple", "circuit", "build", "design", "diagram",
    ];
    let words: Vec<String> = prompt
        .to_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty() && !STOP.contains(w))
        .take(5)
        .map(|w| w.to_string())
        .collect();
    let mut base = words.join("-");
    base.truncate(40);
    let base = base.trim_matches('-').to_string();
    let base = if base.is_empty() { kind.to_string() } else { base };
    let dir = kind_dir(kind);
    let mut slug = base.clone();
    let mut n = 2;
    while dir.join(&slug).exists() {
        slug = format!("{base}-{n}");
        n += 1;
    }
    slug
}

pub fn ensure_dirs() {
    let p = get();
    for d in KINDS.iter().map(|k| kind_dir(k)).chain([p.data.join("trash")]) {
        let _ = std::fs::create_dir_all(d);
    }
}

pub fn to_forward(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "/")
}
