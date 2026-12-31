//! Jobs, all done with Gemini (see gemini.rs):
//!   new     plan the request (the user may type three words: the planner works out what they mean and
//!           whether it is a 3D model, a diagram, a circuit or an app), then build it, check it, fix it
//!   retry   rebuild from the original request
//!   refine  change it ("make it a V8", "add a turbo")
//!   fix     repair an error the page reported
//!   ask     answer a question about it (streamed)
//!   real    find real photos (outside + cutaway) on Wikimedia Commons and label their parts
//! Every build is checked headless (runtime/check.mjs, runtime/diagram/check.mjs, runtime/circuit/check.mjs, runtime/check-web.mjs) and
//! sent back to Gemini with the problems, up to three times. A reply that Gemini cut off is never written to disk.

use crate::gemini::{self, GErr, Gen};
use crate::{library, paths};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const FIX_ROUNDS: usize = 3;

#[derive(Deserialize, Clone, Debug)]
pub struct JobReq {
    pub kind: String,          // "auto" | "model" | "diagram" | "circuit" | "project"
    pub mode: String,          // "new" | "retry" | "refine" | "fix" | "ask" | "real"
    pub slug: Option<String>,
    pub prompt: String,
    pub level: Option<String>, // "simple" | "standard" | "expert"
}

type Jobs = Mutex<HashMap<String, Arc<AtomicBool>>>;
fn jobs() -> &'static Jobs {
    static J: OnceLock<Jobs> = OnceLock::new();
    J.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn cancel(id: &str) -> bool {
    if let Some(f) = jobs().lock().unwrap().get(id) {
        f.store(true, Ordering::Relaxed);
        return true;
    }
    false
}

pub fn running() -> Vec<String> {
    jobs().lock().unwrap().keys().cloned().collect()
}

// ---------- events ----------

#[derive(Clone)]
struct Ev {
    app: Option<AppHandle>, // None in tests: nothing is sent or logged to a file
    base: Arc<Mutex<Value>>,
}

impl Ev {
    fn set(&self, k: &str, v: Value) {
        self.base.lock().unwrap()[k] = v;
    }
    fn send(&self, typ: &str, extra: Value) {
        let mut p = self.base.lock().unwrap().clone();
        p["type"] = json!(typ);
        if let (Some(o), Some(e)) = (p.as_object_mut(), extra.as_object()) {
            for (k, v) in e {
                o.insert(k.clone(), v.clone());
            }
        }
        let Some(app) = &self.app else {
            if typ == "log" { println!("  {}", p["text"].as_str().unwrap_or("")); }
            return;
        };
        if typ != "delta" && typ != "progress" {
            self.write_log(&p);
        }
        let _ = app.emit("job", p);
    }
    /// Every job keeps a plain-text log in data/logs/<job id>.log (also when it fails before an item folder exists).
    fn write_log(&self, p: &Value) {
        use std::io::Write;
        let d = paths::get().data.join("logs");
        let _ = std::fs::create_dir_all(&d);
        let id = p["id"].as_str().unwrap_or("job");
        let typ = p["type"].as_str().unwrap_or("");
        let text = match typ {
            "planned" => format!("planned: {} | {}", p["title"].as_str().unwrap_or(""), p["brief"].as_str().unwrap_or("")),
            "done" => format!("done in {}s{}", p["secs"], if p["problems"].is_null() { String::new() } else { format!(" | problems: {}", p["problems"]) }),
            "error" => format!("ERROR: {}", p["text"].as_str().unwrap_or("")),
            "start" => format!("start: mode={} kind={} slug={}", p["mode"].as_str().unwrap_or(""), p["kind"].as_str().unwrap_or(""), p["slug"]),
            _ => {
                let mark = if p["warn"] == true { "! " } else if p["good"] == true { "+ " } else { "" };
                format!("{mark}{}", p["text"].as_str().unwrap_or(""))
            }
        };
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(d.join(format!("{id}.log"))) {
            let _ = writeln!(f, "{} {}", chrono::Local::now().format("%H:%M:%S"), text);
        }
    }
    fn log(&self, text: &str) {
        self.send("log", json!({ "text": text }));
    }
    fn good(&self, text: &str) {
        self.send("log", json!({ "text": text, "good": true }));
    }
    fn warn(&self, text: &str) {
        self.send("log", json!({ "text": text, "warn": true }));
    }
}

// ---------- helpers ----------

fn node() -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).map(|d| d.join("node.exe")).find(|p| p.is_file())
}

/// Windows' long form of a path (`\\?\C:\...`) in the short form that node's permissions compare with.
fn short_path(p: &Path) -> String {
    let s = p.to_string_lossy();
    s.strip_prefix(r"\\?\").filter(|r| r.as_bytes().get(1) == Some(&b':')).unwrap_or(&s).to_string()
}

/// `node --version` -> can it lock a script in with `--permission`?
fn can_lock(version: &str) -> bool {
    let mut n = version.trim().trim_start_matches('v').split('.').map(|x| x.parse::<u32>().unwrap_or(0));
    match (n.next().unwrap_or(0), n.next().unwrap_or(0)) { (22, minor) => minor >= 13, (23, minor) => minor >= 5, (major, _) => major >= 24 }
}

/// The model and diagram checkers run code that Gemini wrote. It may read the runtime and its own folder and nothing
/// else (so not `.env`), write nothing and start no programs; from Node 25 it cannot use the network either.
fn locked_in(node: &Path, dir: &Path) -> Vec<String> {
    static CAN: OnceLock<bool> = OnceLock::new();
    let can = *CAN.get_or_init(|| {
        let mut c = Command::new(node);
        #[cfg(windows)]
        c.creation_flags(CREATE_NO_WINDOW);
        c.arg("--version").output().map(|o| can_lock(&String::from_utf8_lossy(&o.stdout))).unwrap_or(false)
    });
    if !can {
        return vec![];
    }
    vec!["--permission".into(), "--allow-worker".into(), "--disable-warning=SecurityWarning".into(),
         format!("--allow-fs-read={}", short_path(&runtime())), format!("--allow-fs-read={}", short_path(dir))]
}

/// The web app and circuit checkers only read what Gemini wrote; the other two load it.
fn runs_the_code(script: &Path) -> bool {
    script.ends_with("runtime/check.mjs") || script.ends_with("diagram/check.mjs")
}

/// Runs a checker with node; returns (passed, output).
fn run_node(script: &Path, args: &[&str], cwd: &Path, ok_marker: Option<&str>) -> (bool, String) {
    let Some(n) = node() else { return (true, "node not found: skipped the check".into()) };
    let mut c = Command::new(&n);
    #[cfg(windows)]
    c.creation_flags(CREATE_NO_WINDOW);
    c.env_remove("GEMINI_API_KEY");
    if runs_the_code(script) {
        c.args(locked_in(&n, cwd));
    }
    match c.arg(short_path(script)).args(args).current_dir(cwd).output() {
        Ok(o) => {
            let s = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
            let ok = match ok_marker { Some(m) => s.contains(m), None => o.status.success() };
            (ok, s.trim().to_string())
        }
        Err(e) => (true, format!("could not run node: {e}")),
    }
}

fn level_text(level: &str) -> &'static str {
    match level {
        "simple" => "a curious 10-year-old: very plain words, no formulas, 3 or 4 stages, 6 to 10 named parts",
        "expert" => "an engineering student: correct technical terms, real numbers and units, 4 to 6 stages, 12 to 18 named parts",
        _ => "a curious 14-year-old: plain words, 3 to 5 stages, 8 to 14 named parts",
    }
}

fn read(p: &Path) -> String {
    std::fs::read_to_string(p).unwrap_or_default()
}

/// The last fenced code block in a reply (```js, ```json, ```), or the reply itself.
fn code_block(reply: &str, langs: &[&str]) -> String {
    let mut best: Option<String> = None;
    let mut rest = reply;
    while let Some(i) = rest.find("```") {
        let after = &rest[i + 3..];
        let Some(nl) = after.find('\n') else { break }; // a stray fence at the very end
        let lang = after[..nl].trim().to_lowercase();
        let body = &after[nl + 1..];
        let Some(end) = body.find("\n```").or_else(|| body.find("```")) else { break };
        if lang.is_empty() || langs.iter().any(|l| *l == lang) {
            best = Some(body[..end].to_string());
        }
        rest = &body[end + 3..].trim_start_matches('`');
    }
    best.unwrap_or_else(|| reply.trim().to_string())
}

fn runtime() -> PathBuf {
    paths::get().runtime.clone()
}

// ---------- the planner ----------

const PLANNER: &str = r#"You are the planner inside Workshop, a desktop app that turns a short request into one of:
  "model"   an interactive 3D model that shows how a machine, mechanism, device or natural process works
            (engines, gearboxes, keyboards, locks, watches, pumps, the heart, a jet engine, a turbocharger...)
  "diagram" an animated, interactive diagram of an idea or process that has no machine to look at: algorithms and data
            structures, how computers, networks and AI work, protocols, queues and systems, maths, statistics, economics,
            feedback loops (sorting, a cache, TCP, public-key encryption, attention, compound interest, supply and demand)
  "circuit" an interactive electronic circuit, analog or digital, with a live simulation
            (LED + resistor, transistor switch, 555 blinker, op-amp amplifier, RC filter, logic gates, flip-flops, counters)
  "project" a working web app, website, game or tool
People often type only a few words ("v8", "turbo", "half adder", "todo app"). Work out exactly what they most likely
want and write a complete, specific build brief, so the builder never needs to ask anything.

Return JSON only:
{
  "kind": "model" | "diagram" | "circuit" | "project",
  "title": "short page title, e.g. How a V8 engine works",
  "subject": "the thing itself, e.g. V8 engine",
  "brief": "the full build brief (plain text, can be long, see below)",
  "search": { "photo": "the plain name of the thing in 1 to 3 words, to search Wikimedia Commons (every word must match, so no adjectives)", "cutaway": "the same 1 or 2 word name plus the single word cutaway" }
}

The brief for a "model": the single driver of the cycle (e.g. crank angle 0..720 deg); the stages of one cycle in order,
each with what happens and why; every part (name, shape, rough size relative to the others, material/colour, how it moves
as a function of the cycle position, a one-line job description); flows to show (air, fuel, exhaust, coolant, oil, current);
live readouts with real numbers and units; one or two controls (throttle, rpm, load, boost...); the sounds the real thing
makes and exactly when (e.g. "engine: the recorded V6 engine sound, 750 rpm at idle to 5400 at full throttle, load = throttle";
"turbo: a continuous whine whose pitch follows turbo speed"; "keyswitch: a click at actuation, a thock at bottom-out");
4 to 6 facts; 3 quiz questions. Keep it buildable from simple shapes (boxes, cylinders, gears, tubes, springs, lathe profiles).
The brief for a "diagram": the one question it answers, and what most people wrongly expect; the rules of the process,
exactly, so that they can be simulated step by step (every state, what changes it, in which order); a small concrete example
with real values (which items, which numbers) that makes every important case happen within 10 to 40 steps, the surprising one
too; what is drawn and where (which boxes, rows, tables, bars or graphs, what travels between them), choosing the form that shows
the mechanism itself, never plain boxes with arrows when the thing has an order, a size or a position; 3 to 6 stages, each with
what happens and why; one to three controls that change the outcome visibly; 2 to 4 live readouts; two "now you try" tasks that
can be solved only by understanding it (a goal, never the settings), and the settings that solve them; what the diagram simplifies; 3 facts; 3 quiz questions. The page already has play, pause, step, speed and restart: controls are only
sliders and choices that change the example or the rules. No random data.
The brief for a "circuit": the purpose; analog or digital; every component with its value; exactly how they connect (name
the nets); what the user can press, switch or turn; which nodes to probe on the scope; 3 to 5 explanation stages, each naming
the components to highlight; facts; 3 quiz questions. Use only parts a hobbyist would use (see the list in the request).
The brief for a "project": the features, the screens, what is saved, the look.
Prefer the kind of the tab the user was on unless the request clearly asks for another kind ("app", "website", "game",
"tool", "tracker" -> project; "circuit", "LED", "resistor", "transistor", "amplifier", "logic gate", "flip-flop", "555",
"filter", "rectifier" -> circuit; something you could hold, cut open or see under a microscope -> model; software, rules, numbers,
algorithms, protocols and other things without a shape -> diagram)."#;

#[derive(Default, Clone)]
struct Plan {
    kind: String,
    title: String,
    subject: String,
    brief: String,
    search: Value,
}

/// Used when the planner call fails: the builder gets the user's words and the kind of the tab they were on.
fn fallback_plan(prompt: &str, hint: &str) -> Plan {
    let p = prompt.trim();
    let kind = if paths::KINDS.contains(&hint) { hint.to_string() } else { "model".into() };
    let first = p.chars().next().map(|c| c.to_uppercase().collect::<String>() + &p[c.len_utf8()..]).unwrap_or_default();
    let title = match kind.as_str() { "project" => p.to_string(), "diagram" => first, _ => format!("How {p} works") };
    let brief = match kind.as_str() {
        "circuit" => format!("Build this circuit: {p}. Work out the usual hobbyist version, pick every component value, name the nets, add controls the user can press or turn, scope probes, 3 to 5 explanation stages, facts and 3 quiz questions."),
        "diagram" => format!("Explain this idea as an animated diagram: {p}. Work out the exact rules, simulate them step by step on a small concrete example with real values, 3 to 6 stages, one to three controls that change the outcome, live readouts, two tasks the user can solve with the controls, what is simplified, 3 facts and 3 quiz questions."),
        "project" => format!("Build this as a working web app: {p}. Choose sensible features, screens, saved data and a clean look."),
        _ => format!("Explain how this works as an animated 3D model: {p}. Work out the real mechanism, its parts and the stages of one cycle; add flows, live readouts with real numbers, one or two controls, the sounds it really makes at the right moments, 4 to 6 facts and 3 quiz questions."),
    };
    Plan { kind, title, subject: p.to_string(), brief, search: json!({ "photo": p, "cutaway": format!("{p} cutaway") }) }
}

fn plan(ev: &Ev, cancel: &Arc<AtomicBool>, prompt: &str, hint: &str, level: &str) -> Result<Plan, GErr> {
    let msg = format!(
        "Tab the user was on: {hint}\nAudience: {}\nCircuit parts available: {}\n\nRequest: {prompt}",
        level_text(level),
        "battery, dc voltage source, ac (sine) source, clock (square wave), resistor, potentiometer, capacitor, inductor, diode, led, zener, switch, pushbutton, lamp, motor, buzzer, npn, pnp, nmos, opamp, 555 timer, and/or/not/nand/nor/xor gates, d flip-flop, 4-bit counter, 7-segment display, relay, ground"
    );
    let contents = vec![json!({ "role": "user", "parts": [{ "text": msg }] })];
    let t = generate_patiently(ev, &Gen { system: PLANNER, contents, json: true, temperature: 0.4, patience: 90, think: 0 }, cancel, |_| {})?.text;
    let v: Value = serde_json::from_str(code_block(&t, &["json"]).trim()).unwrap_or(json!({}));
    let mut kind = v["kind"].as_str().unwrap_or("").to_string();
    if !paths::KINDS.contains(&kind.as_str()) {
        kind = if hint == "auto" { "model".into() } else { hint.into() };
    }
    Ok(Plan {
        kind,
        title: v["title"].as_str().unwrap_or(prompt).trim().to_string(),
        subject: v["subject"].as_str().unwrap_or(prompt).trim().to_string(),
        brief: v["brief"].as_str().map(|s| s.to_string()).unwrap_or_else(|| prompt.to_string()),
        search: v["search"].clone(),
    })
}

// ---------- builders ----------

fn model_system() -> String {
    let rt = runtime();
    format!(
        "You write model.js files for the Workshop 3D explainer runtime. Follow this API exactly.\n\n{}\n\n\
         Worked example (runtime/examples/engine.js), study how it drives every part from t:\n```js\n{}\n```\n\n\
         Reply with the complete model.js in ONE ```js code block. No imports. Nothing after the block.",
        read(&rt.join("API.md")),
        read(&rt.join("examples").join("engine.js"))
    )
}

fn circuit_system() -> String {
    let rt = runtime().join("circuit");
    format!(
        "You write circuit.json files for the Workshop circuit simulator. Follow this format exactly.\n\n{}\n\n\
         Worked example:\n```json\n{}\n```\n\nReply with the complete circuit.json in ONE ```json code block.",
        read(&rt.join("CIRCUIT.md")),
        read(&rt.join("examples").join("blinker.json"))
    )
}

fn diagram_system() -> String {
    let rt = runtime().join("diagram");
    format!(
        "You write diagram.js files for the Workshop diagram runtime. Follow this format exactly.\n\n{}\n\n\
         Worked example (study how simulate() is the real algorithm and draw() only shows it):\n```js\n{}\n```\n\n\
         Reply with the complete diagram.js in ONE ```js code block. No imports. Nothing after the block.",
        read(&rt.join("DIAGRAM.md")),
        read(&rt.join("examples").join("cache.js"))
    )
}

const PROJECT_SYSTEM: &str = "You build complete, working web apps that run as static files in an embedded browser.\n\
Rules:\n- index.html is the entry point. Plain HTML, CSS and JavaScript (ES modules are fine). No build step, no npm, no server code.\n\
- Libraries from https://cdn.jsdelivr.net or https://unpkg.com are fine. Save data in localStorage.\n\
- Polished, responsive, accessible, with a real <title>. Everything must actually work: no placeholders, no TODOs.\n\
- Never include passages from books, songs or articles that are still in copyright: your reply is cut off when you do. If the request names \
such a work, write your own original text in its place or use short public-domain text, and let the user load their own .txt file.\n\
- Output every file in this exact format, one after another, and nothing else:\n\
=== FILE: index.html ===\n<file content>\n=== END ===\n\
- Paths are relative, like index.html, app.js, styles.css (no folders above the app).";

fn parse_files(reply: &str) -> Vec<(String, String)> {
    let mut out = vec![];
    let mut rest = reply;
    while let Some(i) = rest.find("=== FILE:") {
        let after = &rest[i + 9..];
        let Some(nl) = after.find('\n') else { break };
        let name = after[..nl].trim().trim_end_matches("===").trim().to_string();
        let body = &after[nl + 1..];
        let (content, tail) = body.split_once("\n=== END ===").or_else(|| body.split_once("=== END ===")).unwrap_or((body, ""));
        let content = content.to_string();
        rest = tail;
        let clean = name.replace('\\', "/");
        let ok = !clean.is_empty() && !clean.starts_with('/') && !clean.contains("..") && !clean.contains(':')
            && clean.split('/').all(|c| !c.is_empty() && c.chars().all(|ch| ch.is_ascii_alphanumeric() || "-_.".contains(ch)));
        if ok && clean != "meta.json" {
            out.push((clean, content));
        }
    }
    out
}

/// Text files of a project, for refine/fix/ask context.
fn project_files(dir: &Path) -> String {
    let mut s = String::new();
    fn walk(base: &Path, d: &Path, s: &mut String) {
        let Ok(rd) = std::fs::read_dir(d) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                if p.file_name().map(|n| n != "voice" && n != "real").unwrap_or(false) { walk(base, &p, s); }
                continue;
            }
            let name = p.strip_prefix(base).map(|x| paths::to_forward(x)).unwrap_or_default();
            let ext = p.extension().and_then(|x| x.to_str()).unwrap_or("");
            if name == "meta.json" || !["html", "css", "js", "json", "svg", "txt", "md"].contains(&ext) { continue; }
            if s.len() > 400_000 { return; }
            s.push_str(&format!("=== FILE: {name} ===\n{}\n=== END ===\n", read(&p)));
        }
    }
    walk(dir, dir, &mut s);
    s
}

/// What to tell Gemini when its reply was cut off, so that the next one gets to the end.
fn cut_advice(why: &str) -> &'static str {
    match why {
        "RECITATION" => "It repeated published text word for word. Do not quote books, songs, articles or existing code: write your own original text instead.",
        "MAX_TOKENS" => "It was too long. Write it more compactly, with less repeated markup and less sample data.",
        "SAFETY" | "PROHIBITED_CONTENT" | "BLOCKLIST" | "SPII" => "Part of it was blocked by the content filter. Leave that part out.",
        _ => "It ended early.",
    }
}

/// The same reason, for the user.
fn cut_plain(why: &str) -> &'static str {
    match why {
        "RECITATION" => "it was repeating published text, such as a book that is still in copyright",
        "MAX_TOKENS" => "the answer got too long",
        "SAFETY" | "PROHIBITED_CONTENT" | "BLOCKLIST" | "SPII" => "its content filter blocked part of it",
        _ => "the answer ended early",
    }
}

const REVIEWER: &str = r#"You are an expert reviewer. Someone else wrote an animated diagram that teaches an idea to a curious beginner; you did not
write it and owe it nothing. A checker has already made sure that it runs and that nothing overlaps. You judge whether it is TRUE.
You get the request, the file, and every step as the user reads it for several settings. Work through the steps yourself and look for:
1. Faked results: a value that is forced, written down by hand, or called mock, so that it does not follow from the real rules.
2. Mistakes: a wrong rule, a wrong order of events, a number that does not follow from the step before, readouts
   that contradict each other or the step line (a "most so far" below the present value, a count that is one behind), a wrong fact, a wrong quiz answer,
   a text or step line that is not true for what happens or stops being true when a control changes.
3. A step that is missing, without which the idea cannot be understood.
4. Tasks that give their own answer away by naming the settings, or whose explanation is wrong. Every task is shown solved: count its steps and
   compare each number in what the user is then told with that run.
Report only what you are sure of and what matters to someone learning this. Rounding and simplifying are fine if the file says so under "simplified".
Do not report style, layout, wording or ideas for more.
Work before you judge. Return JSON only, in this order:
{"claims": [{"where": "run and step", "claim": "what the step line, stage name or readout says HAPPENS or IS the case", "rule": "when that is true, in general",
  "numbers": "the values that decide it: from the step BEFORE, and the settings", "holds": true}],
 "problems": [{"what": "what is wrong and where, with the correct value", "fix": "what to do"}]}
"claims": go through every step of every run and take each claim that could be false: something is full, dropped, lost, found, bigger, sorted, finished, the first,
the best, a count, a total. Never take the page's word for it, the page is what you are testing: a readout does not prove a step line, both can be wrong.
Example: {"where": "Start, step 6", "claim": "the glass overflows", "rule": "only when it was full before", "numbers": "before: 2 of 5", "holds": false}.
Skip plain moves that claim nothing. One entry for claims that repeat. 8 to 25 entries, the most doubtful first. Every claim that does not hold belongs to a problem.
"problems": the worst first, 6 at most, or [] when all of it is right."#;

/// Seconds to wait when every model is overloaded, before asking them all again.
const WAITS: [u64; 3] = if cfg!(test) { [0, 0, 0] } else { [15, 30, 60] };

/// `gemini::generate` for builds: rushes at Gemini usually pass within a minute or two, so it waits instead of giving up.
fn generate_patiently(ev: &Ev, g: &Gen, cancel: &Arc<AtomicBool>, mut on_delta: impl FnMut(&str)) -> Result<gemini::Reply, GErr> {
    for secs in WAITS {
        match gemini::generate(g, cancel, &mut on_delta) {
            Err(e) if e.busy() => ev.log(&format!("Gemini is busy. Trying again in {secs} seconds")),
            r => return r,
        }
        for _ in 0..secs * 4 {
            if cancel.load(Ordering::Relaxed) { return Err(GErr::Cancelled); }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
    }
    gemini::generate(g, cancel, on_delta)
}

/// A second opinion on a diagram that runs: a new request that did not write it checks the maths and the facts.
/// Returns what has to be fixed ("" = nothing found).
fn second_look(ev: &Ev, brief: &str, file: &str, story: &str, cancel: &Arc<AtomicBool>) -> Result<String, GErr> {
    let msg = format!("The request:\n{brief}\n\nThe file:\n```js\n{file}\n```\n\nWhat the user reads:\n{story}");
    let contents = vec![json!({ "role": "user", "parts": [{ "text": msg }] })];
    let r = generate_patiently(ev, &Gen { system: REVIEWER, contents, json: true, temperature: 0.2, patience: 150, think: 8192 }, cancel, |_| {})?;
    #[cfg(test)]
    if std::env::var("RAW").is_ok() { println!("{}: {}", r.model, r.text); }
    if let Some(why) = r.cut { return Err(GErr::Other(format!("the review stopped early: {}", cut_plain(&why)))); }
    let v: Value = serde_json::from_str(code_block(&r.text, &["json"]).trim()).map_err(|_| GErr::Other("the review was not readable".into()))?;
    let mut list = v["problems"].as_array().cloned().unwrap_or_default();
    // it worked out that something is false and then forgot to report it
    if list.is_empty() {
        list = v["claims"].as_array().into_iter().flatten().filter(|c| c["holds"] == json!(false)).map(|c| {
            let t = |k: &str| c[k].as_str().unwrap_or("").to_string();
            json!({ "what": format!("{}: it says \"{}\", but that is true {} ({}).", t("where"), t("claim"), t("rule"), t("numbers")), "fix": "Make the text follow from the real values." })
        }).collect();
    }
    Ok(list.iter().take(6).filter_map(|p| p["what"].as_str().map(|w| format!("- {w} Fix: {}", p["fix"].as_str().unwrap_or("correct it.")))).collect::<Vec<_>>().join("\n"))
}

struct Built {
    reply: String,
    problems: String,
    model: String,
}

/// Generate -> write -> check -> (fix)*. `first` is the opening user message.
fn build_loop(ev: &Ev, kind: &str, dir: &Path, first: String, cancel: &Arc<AtomicBool>) -> Result<Built, GErr> {
    let brief = first.clone();
    let mut reviewed: Option<(String, String)> = None; // diagrams: the version that ran, and what the reviewer said about it
    let system = match kind { "circuit" => circuit_system(), "diagram" => diagram_system(), "project" => PROJECT_SYSTEM.to_string(), _ => model_system() };
    let mut contents = vec![json!({ "role": "user", "parts": [{ "text": first }] })];
    let mut problems = String::new();
    let mut settled = false; // the file on disk passed everything
    let mut used = String::new();
    let mut last_reply = String::new();
    let mut last_round = FIX_ROUNDS;
    for round in 0.. {
        if round == 0 { ev.log("Writing it with Gemini"); } else { ev.log(&format!("Fixing the problems (round {round})")); }
        let mut chars = 0usize;
        let mut next_mark = 4000usize;
        let answer = generate_patiently(ev, &Gen { system: &system, contents: contents.clone(), json: false, temperature: 0.6, patience: 240, think: 0 }, cancel, |d| {
            chars += d.len();
            if chars >= next_mark {
                ev.send("progress", json!({ "chars": chars }));
                next_mark += 4000;
            }
        });
        let gemini::Reply { text: reply, model, cut } = match answer {
            Ok(r) => r,
            // Gemini gives up while repairing: what is on disk stays, and the user hears what is still wrong with it
            Err(e) if !matches!(e, GErr::Cancelled | GErr::NoKey) && (!problems.is_empty() || reviewed.is_some()) => {
                ev.warn(&format!("Could not finish the repairs: {e}"));
                break;
            }
            Err(e) => return Err(e),
        };
        used = model;
        // half a file is worse than none: keep what is on disk and ask again
        if let Some(why) = cut {
            ev.warn(&format!("Gemini stopped before the end ({why}): {}", cut_plain(&why)));
            if round >= last_round {
                if problems.is_empty() && reviewed.is_none() {
                    return Err(GErr::Other(format!("Gemini kept stopping before the end: {}. Nothing was changed. Try asking for it in a different way.", cut_plain(&why))));
                }
                break; // an earlier round was written, with known problems
            }
            let note = format!("Your last reply was cut off before the end and was thrown away. {} Reply again from the start, with everything complete.", cut_advice(&why));
            if let Some(parts) = contents.last_mut().and_then(|c| c["parts"].as_array_mut()) {
                parts.truncate(1); // the message itself, without the note from an earlier cut
                parts.push(json!({ "text": note }));
            }
            continue;
        }
        last_reply = reply.clone();
        // write the result
        let written: Vec<String> = match kind {
            "project" => {
                let files = parse_files(&reply);
                for (name, content) in &files {
                    let p = dir.join(name);
                    if let Some(parent) = p.parent() { let _ = std::fs::create_dir_all(parent); }
                    let _ = std::fs::write(&p, content);
                }
                files.into_iter().map(|f| f.0).collect()
            }
            "circuit" => {
                let code = code_block(&reply, &["json"]);
                let _ = std::fs::write(dir.join("circuit.json"), code);
                vec!["circuit.json".into()]
            }
            _ => {
                let code = code_block(&reply, &["js", "javascript", "mjs"]);
                let _ = std::fs::write(dir.join(paths::entry_file(kind)), code);
                vec![paths::entry_file(kind).into()]
            }
        };
        ev.log(&format!("Wrote {} ({} KB)", written.join(", "), reply.len() / 1024));
        // check it
        let rt = runtime();
        let (ok, out) = match kind {
            "project" => run_node(&rt.join("check-web.mjs"), &["."], dir, Some("CHECK OK")),
            "circuit" => run_node(&rt.join("circuit").join("check.mjs"), &["circuit.json"], dir, Some("CHECK OK")),
            "diagram" => run_node(&rt.join("diagram").join("check.mjs"), &["diagram.js", "--story"], dir, Some("CHECK OK")),
            _ => run_node(&rt.join("check.mjs"), &["model.js"], dir, Some("CHECK OK")),
        };
        if ok {
            if out.contains("CHECK OK") {
                ev.good(if kind == "project" { "Checked: every page and script is complete" } else { "Checked: it builds and runs without errors" });
            } else {
                ev.warn(&format!("Not checked: {out}"));
            }
            problems.clear();
            settled = true;
            if kind != "diagram" || reviewed.is_some() || !out.contains("CHECK OK") { break; }
            // it runs, but is it true? One second opinion, then one more chance to put it right
            ev.log("A second look: checking the facts and the maths");
            let file = read(&dir.join(paths::entry_file(kind)));
            let story = out.split_once("STORY\n").and_then(|x| x.1.split_once("\nEND OF STORY")).map(|x| x.0).unwrap_or("");
            match second_look(ev, &brief, &file, story, cancel) {
                Ok(found) if found.is_empty() => { ev.good("Reviewed: no mistakes found"); break; }
                Ok(found) => {
                    ev.warn(&format!("The review found:\n{found}"));
                    contents.push(json!({ "role": "model", "parts": [{ "text": reply }] }));
                    contents.push(json!({ "role": "user", "parts": [{ "text": format!("The checker is happy, but an expert who read it found:\n{found}\n\nPut every point right (check each one yourself first) and keep the rest. Return the complete corrected file in one ```js block.") }] }));
                    reviewed = Some((file, found));
                    settled = false;
                    last_round = last_round.max(round + 2); // a late review still gets a correction, and one repair of it
                    continue;
                }
                Err(e @ (GErr::Cancelled | GErr::NoKey)) => return Err(e),
                Err(e) => { ev.warn(&format!("Not reviewed ({e}): it runs, but nobody checked the facts a second time")); break; }
            }
        }
        problems = out.chars().take(6000).collect();
        ev.warn("The checker found problems");
        if round >= last_round { break; }
        let what = match kind { "project" => "Return every changed file again in the === FILE: === format.", "circuit" => "Return the complete corrected circuit.json in one ```json block.", _ => "Return the complete corrected file in one ```js block." };
        contents.push(json!({ "role": "model", "parts": [{ "text": reply }] }));
        contents.push(json!({ "role": "user", "parts": [{ "text": format!("The checker reported:\n{problems}\n\nFix every problem. {what}") }] }));
    }
    // no corrected version that runs: the one before it did, so keep that and say what is wrong with it
    if let (false, Some((file, found))) = (settled, reviewed) {
        ev.warn("The corrections did not work out, so the version before them stays");
        let _ = std::fs::write(dir.join(paths::entry_file(kind)), file);
        problems = format!("It works, but a review found mistakes in the content:\n{found}");
    }
    let summary = summarize(kind, dir);
    Ok(Built { reply: if summary.is_empty() { last_reply.chars().take(300).collect() } else { summary }, problems, model: used })
}

fn summarize(kind: &str, dir: &Path) -> String {
    match kind {
        "project" => library::title_from_html(dir).map(|t| format!("Built {t}.")).unwrap_or_default(),
        "circuit" => serde_json::from_str::<Value>(&read(&dir.join("circuit.json"))).ok().and_then(|v| v["title"].as_str().map(|t| format!("Built {t}."))).unwrap_or_default(),
        _ => library::title_from_js(dir, kind).map(|t| format!("Built {}.", t.replace("<em>", "").replace("</em>", ""))).unwrap_or_default(),
    }
}

fn first_message(kind: &str, mode: &str, meta: &Value, dir: &Path, prompt: &str, level: &str) -> String {
    let brief = meta["brief"].as_str().unwrap_or(meta["prompt"].as_str().unwrap_or(""));
    let file = if kind == "project" { "" } else { paths::entry_file(kind) };
    let current = if kind == "project" { project_files(dir) } else { format!("```\n{}\n```", read(&dir.join(file))) };
    match mode {
        "new" | "retry" => format!("Audience: {}\n\nBuild this:\n{brief}", level_text(level)),
        "fix" => format!("Here is the current {}:\n{current}\n\nIt shows this error when it runs:\n{prompt}\n\nFind the cause and fix it.", if file.is_empty() { "app" } else { file }),
        _ => {
            let hist: Vec<String> = meta["history"].as_array().map(|h| h.iter().filter_map(|x| x["prompt"].as_str().map(|s| format!("- {s}"))).collect()).unwrap_or_default();
            format!(
                "Original brief:\n{brief}\n{}\nHere is the current {}:\n{current}\n\nChange it: {prompt}\n\nKeep everything else that works. Audience: {}",
                if hist.is_empty() { String::new() } else { format!("Earlier changes:\n{}\n", hist.join("\n")) },
                if file.is_empty() { "app" } else { file },
                level_text(level)
            )
        }
    }
}

// ---------- ask ----------

fn ask(ev: &Ev, kind: &str, dir: &Path, question: &str, cancel: &Arc<AtomicBool>) -> Result<String, GErr> {
    let meta = library::read_meta(dir).unwrap_or(json!({}));
    let title = meta["title"].as_str().unwrap_or("this item");
    let context = match kind {
        "project" => project_files(dir),
        _ => read(&dir.join(paths::entry_file(kind))),
    };
    let real = read(&dir.join("real").join("real.json"));
    let system = format!(
        "You are the friendly expert inside Workshop. The user is looking at \"{title}\" ({}). Answer clearly and correctly in plain words, \
         with real numbers where they help. Short paragraphs or bullet points, no headings. Explain how the real thing works, not the code, \
         unless they ask about the code.\n\nThe item's definition (for reference):\n{}\n{}",
        match kind { "project" => "a web app", "circuit" => "an interactive circuit simulation", "diagram" => "an animated, interactive diagram of an idea", _ => "an interactive 3D model" },
        context.chars().take(120_000).collect::<String>(),
        if real.is_empty() { String::new() } else { format!("\nReal photos and their labelled parts:\n{real}") }
    );
    let mut contents = vec![];
    for c in meta["chat"].as_array().cloned().unwrap_or_default().iter().rev().take(8).rev() {
        contents.push(json!({ "role": "user", "parts": [{ "text": c["q"].as_str().unwrap_or("") }] }));
        contents.push(json!({ "role": "model", "parts": [{ "text": c["a"].as_str().unwrap_or("") }] }));
    }
    contents.push(json!({ "role": "user", "parts": [{ "text": question }] }));
    let r = gemini::generate(&Gen { system: &system, contents, json: false, temperature: 0.5, patience: 240, think: 0 }, cancel, |d| ev.send("delta", json!({ "text": d })))?;
    Ok(match r.cut {
        Some(why) => format!("{}\n\n(Gemini stopped here: {}.)", r.text, cut_plain(&why)),
        None => r.text,
    })
}

// ---------- real photos ----------

fn urlenc(s: &str) -> String {
    s.bytes().map(|b| match b {
        b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
        b' ' => "+".into(),
        _ => format!("%{b:02X}"),
    }).collect()
}

fn strip_html(s: &str) -> String {
    let re = regex::Regex::new(r"<[^>]+>").unwrap();
    re.replace_all(s, "").replace("&amp;", "&").replace("&quot;", "\"").trim().to_string()
}

/// Search Wikimedia Commons for photos. Returns candidates with thumbnail + full URLs and attribution.
/// Commons needs EVERY word to match, so keep queries short.
fn commons(query: &str, n: usize) -> Result<Vec<Value>, String> {
    // 1280 is one of the sizes Wikimedia keeps ready (odd sizes are refused)
    let url = format!(
        "https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit={n}&gsrsearch={}&prop=imageinfo&iiprop=url|extmetadata|size|mime&iiurlwidth=1280",
        urlenc(&format!("{query} filetype:bitmap"))
    );
    // "search is too busy" arrives as a normal answer with an error inside: ask again, never read it as "no photos"
    let mut v = gemini::fetch_json(&url)?;
    for wait in [3, 6, 10] {
        if v["error"].is_null() { break; }
        std::thread::sleep(std::time::Duration::from_secs(wait));
        v = gemini::fetch_json(&url)?;
    }
    if let Some(e) = v["error"]["info"].as_str() { return Err(e.to_string()); }
    let mut out: Vec<(i64, Value)> = vec![];
    if let Some(pages) = v["query"]["pages"].as_object() {
        for p in pages.values() {
            let ii = &p["imageinfo"][0];
            let mime = ii["mime"].as_str().unwrap_or("");
            if !(mime == "image/jpeg" || mime == "image/png") { continue; }
            if ii["width"].as_i64().unwrap_or(0) < 480 { continue; }
            let Some(u) = ii["thumburl"].as_str() else { continue };
            let u = u.split('?').next().unwrap_or(u);
            // a picture smaller than 1280 comes as the original file; skip it if that is huge
            if !u.contains("px-") && ii["size"].as_i64().unwrap_or(0) > 4_000_000 { continue; }
            let md = &ii["extmetadata"];
            out.push((p["index"].as_i64().unwrap_or(99), json!({
                "title": p["title"],
                "url": u,
                "page": ii["descriptionurl"],
                "author": strip_html(md["Artist"]["value"].as_str().unwrap_or("unknown")),
                "license": md["LicenseShortName"]["value"].as_str().unwrap_or(""),
                "w": ii["thumbwidth"], "h": ii["thumbheight"],
            })));
        }
    }
    out.sort_by_key(|x| x.0);
    Ok(out.into_iter().map(|x| x.1).collect())
}

/// "How a bicycle bell mechanism works" -> "bicycle bell": the plain name people use for a photo.
fn core_name(subject: &str) -> String {
    const DROP: &[&str] = &["how", "a", "an", "the", "work", "works", "mechanism", "assembly", "system", "working", "inside", "of", "simple", "basic", "standard", "typical", "modern"];
    // "four-stroke engine turns fuel into motion": the name ends where the verb starts
    const VERB: &[&str] = &["turns", "makes", "boosts", "gives", "converts", "powers", "switches", "blinks", "moves", "keeps", "uses", "is", "are", "and", "with", "for", "in", "to", "from", "that"];
    let w: Vec<&str> = subject.split(|c: char| !(c.is_alphanumeric() || c == '-')).take_while(|w| !VERB.contains(&w.to_lowercase().as_str())).filter(|w| !w.is_empty() && !DROP.contains(&w.to_lowercase().as_str())).take(4).collect();
    if w.is_empty() { subject.trim().to_string() } else { w.join(" ") }
}

/// Runs searches from the most specific to the broadest until there are enough candidates.
fn gather(queries: &[String], want: usize, log: &dyn Fn(&str, &str)) -> Vec<Value> {
    let mut out: Vec<Value> = vec![];
    let mut asked: Vec<String> = vec![];
    for q in queries {
        let q = q.trim().to_string();
        if q.is_empty() || asked.contains(&q.to_lowercase()) { continue; }
        asked.push(q.to_lowercase());
        log("step", &format!("Searching Wikimedia Commons: {q}"));
        match commons(&q, 12) {
            Ok(v) => for c in v { if !out.iter().any(|o| o["title"] == c["title"]) { out.push(c); } },
            Err(e) => log("warn", &format!("Wikimedia Commons: {e}")),
        }
        if out.len() >= want { break; }
    }
    out.truncate(8);
    out
}

fn image_mime(b: &[u8]) -> &'static str {
    if b.starts_with(b"\x89PNG") { "image/png" } else if b.starts_with(b"RIFF") { "image/webp" } else { "image/jpeg" }
}

/// Shows Gemini small versions of all candidates at once and asks for the best outside and cut-open photo.
fn pick_photos(subject: &str, outside: &[Value], cutaway: &[Value]) -> Result<(Option<usize>, Option<usize>), GErr> {
    let small = regex::Regex::new(r"/\d+px-").unwrap();
    // fetched a few at a time: quick, without tripping Wikimedia's limit
    let urls: Vec<String> = outside.iter().chain(cutaway).map(|c| small.replace(c["url"].as_str().unwrap_or(""), "/330px-").to_string()).collect();
    let mut pics: Vec<Option<Vec<u8>>> = vec![];
    for chunk in urls.chunks(3) {
        let hs: Vec<_> = chunk.iter().cloned().map(|u| std::thread::spawn(move || gemini::fetch_bytes(&u).ok())).collect();
        pics.extend(hs.into_iter().map(|h| h.join().ok().flatten()));
    }
    let mut parts = vec![gemini::text_part(&format!(
        "Candidate photos for \"{subject}\". Group A should show the whole thing from outside; group B should show it cut open, sectioned or \
         taken apart so the inside is visible. From each group pick the photo that shows it best: a clear photograph where it is large in the frame. \
         The best available is good enough; it may be a museum piece or an older type. Use -1 only when no photo in the group shows a {subject} at all. \
         Return JSON {{\"a\": number, \"b\": number}} using the photo numbers."
    ))];
    let mut shown = 0;
    for (i, p) in pics.iter().enumerate() {
        let Some(b) = p else { continue };
        let name = if i < outside.len() { format!("A photo {i}:") } else { format!("B photo {}:", i - outside.len()) };
        parts.push(gemini::text_part(&name));
        parts.push(gemini::inline_part(image_mime(b), b));
        shown += 1;
    }
    if shown == 0 { return Err(GErr::Other("the photos could not be downloaded".into())); }
    let t = gemini::quick("", parts, true)?;
    let v: Value = serde_json::from_str(code_block(&t, &["json"]).trim()).map_err(|e| GErr::Other(e.to_string()))?;
    #[cfg(test)]
    println!("  picked {v}");
    let get = |k: &str, n: usize| v[k].as_i64().or_else(|| v[k].as_str().and_then(|s| s.trim().parse().ok())).filter(|&b| b >= 0 && (b as usize) < n).map(|b| b as usize);
    Ok((get("a", outside.len()), get("b", cutaway.len())))
}

fn label_photo(subject: &str, bytes: &[u8], cut: bool) -> Result<Vec<Value>, GErr> {
    let ask = format!(
        "This is a real photo of a {subject}{}. Point to the main parts you can actually see (up to 12). Return JSON: \
         {{\"parts\": [{{\"name\": \"Piston\", \"point\": [y, x], \"info\": \"one or two plain sentences on what this part does\"}}]}} \
         where point is the centre of the part, normalized 0-1000 (y down, x right). Only parts that are really visible.",
        if cut { " cut open to show the inside" } else { "" }
    );
    let t = gemini::once("", vec![gemini::inline_part(image_mime(bytes), bytes), gemini::text_part(&ask)], true)?;
    let v: Value = serde_json::from_str(code_block(&t, &["json"]).trim()).unwrap_or(json!({}));
    let list = v["parts"].as_array().or(v.as_array()).cloned().unwrap_or_default();
    Ok(list.into_iter().filter(|p| p["name"].is_string() && p["point"].as_array().map(|a| a.len() == 2 && a.iter().all(|n| n.is_number())).unwrap_or(false)).collect())
}

/// Finds, downloads and labels real photos into <item>/real. `log(kind, text)`: kind is step | good | warn.
fn real_view(log: &dyn Fn(&str, &str), dir: &Path) -> Result<String, GErr> {
    let meta = library::read_meta(dir).unwrap_or(json!({}));
    let subject = meta["subject"].as_str().or(meta["title"].as_str()).unwrap_or("machine").to_string();
    let core = core_name(&subject);
    let word = |k: &str| meta["search"][k].as_str().unwrap_or("").to_string();
    let outside = gather(&[word("photo"), core.clone()], 5, log);
    let cutaway = gather(&[word("cutaway"), format!("{core} cutaway"), format!("{core} cross section"), format!("{core} parts")], 4, log);
    if outside.is_empty() && cutaway.is_empty() {
        return Err(GErr::Other(format!("Wikimedia Commons has no photos for \"{core}\", or it is not answering right now. Try again in a minute.")));
    }
    log("step", &format!("Gemini is looking at {} photos", outside.len() + cutaway.len()));
    let (a, b) = match pick_photos(&subject, &outside, &cutaway) {
        Ok(x) => x,
        Err(e) => {
            // still show something real: the search's own best match
            log("warn", &format!("Gemini could not choose ({e}); using the best search match"));
            ((!outside.is_empty()).then_some(0), (!cutaway.is_empty()).then_some(0))
        }
    };
    let rd = dir.join("real");
    let _ = std::fs::create_dir_all(&rd);
    let mut views: Vec<Value> = vec![];
    let mut jobs = vec![];
    for (key, cand, cut) in [("outside", a.map(|i| &outside[i]), false), ("cutaway", b.map(|i| &cutaway[i]), true)] {
        let Some(c) = cand else { log("warn", &format!("None of the {key} photos fit")); continue };
        let bytes = match gemini::fetch_bytes(c["url"].as_str().unwrap_or("")) {
            Ok(b) => b,
            Err(e) => { log("warn", &format!("The {key} photo could not be downloaded: {e}")); continue }
        };
        let file = format!("{key}.{}", if image_mime(&bytes) == "image/png" { "png" } else { "jpg" });
        std::fs::write(rd.join(&file), &bytes).map_err(|e| GErr::Other(format!("could not save the photo: {e}")))?;
        views.push(json!({ "key": key, "file": file, "w": c["w"], "h": c["h"], "parts": [],
            "source": { "title": c["title"], "page": c["page"], "author": c["author"], "license": c["license"] } }));
        let subject = subject.clone();
        jobs.push((key, std::thread::spawn(move || label_photo(&subject, &bytes, cut))));
    }
    if views.is_empty() {
        return Err(GErr::Other(format!("Looked at {} photos of \"{core}\" but none was a good match.", outside.len() + cutaway.len())));
    }
    let save = |views: &Vec<Value>| {
        let real = json!({ "subject": core, "views": views, "at": chrono::Utc::now().to_rfc3339() });
        std::fs::write(rd.join("real.json"), serde_json::to_string_pretty(&real).unwrap_or_default()).map_err(|e| GErr::Other(e.to_string()))
    };
    // the photos can be looked at now; the part names follow
    save(&views)?;
    log("photos", "Photos are in. Labelling the parts");
    for (i, (key, h)) in jobs.into_iter().enumerate() {
        match h.join() {
            Ok(Ok(parts)) => {
                log("good", &format!("{} parts found in the {key} photo", parts.len()));
                views[i]["parts"] = json!(parts);
                save(&views)?;
            }
            Ok(Err(e)) => log("warn", &format!("No part names for the {key} photo this time: {e}")),
            Err(_) => {}
        }
    }
    Ok(format!("Found {} real photo{} of the {core}.", views.len(), if views.len() == 1 { "" } else { "s" }))
}

// ---------- start ----------

pub fn start(app: AppHandle, req: JobReq) -> Result<Value, String> {
    if gemini::key().is_none() {
        return Err(GErr::NoKey.to_string());
    }
    let id = format!("job-{}", chrono::Utc::now().timestamp_millis());
    let cancel = Arc::new(AtomicBool::new(false));
    jobs().lock().unwrap().insert(id.clone(), cancel.clone());

    let kind0 = if req.kind == "auto" { "auto".to_string() } else { req.kind.clone() };
    let slug0 = if req.mode == "new" { None } else { req.slug.clone().filter(|s| paths::valid_slug(s)) };
    if req.mode != "new" && slug0.as_ref().and_then(|s| paths::item_dir(&kind0, s)).map(|d| !d.is_dir()).unwrap_or(true) {
        jobs().lock().unwrap().remove(&id);
        return Err("That item no longer exists.".into());
    }
    let info = json!({ "id": id, "slug": slug0, "kind": kind0, "mode": req.mode });
    let ev = Ev { app: Some(app), base: Arc::new(Mutex::new(info.clone())) };

    std::thread::spawn(move || {
        let started = std::time::Instant::now();
        // a crash in here must still end the job, or the item would say "building" until the app is restarted
        let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run_job(&ev, &req, &cancel))).unwrap_or_else(|_| {
            let b = ev.base.lock().unwrap_or_else(|p| p.into_inner()).clone();
            let dir = b["slug"].as_str().and_then(|s| paths::item_dir(b["kind"].as_str().unwrap_or(""), s));
            Err((GErr::Other("Something went wrong inside Workshop. Try again.".into()), dir))
        });
        jobs().lock().unwrap().remove(&id);
        let secs = started.elapsed().as_secs();
        match res {
            Ok(mut done) => {
                done["secs"] = json!(secs);
                ev.send("done", done);
            }
            Err((e, dir)) => {
                let meta = dir.as_ref().map(|d| {
                    let m = library::read_meta(d).unwrap_or(json!({}));
                    if m["status"] == "building" {
                        let entry = paths::entry_file(m["kind"].as_str().unwrap_or("model"));
                        let st = if !d.join(entry).is_file() { "failed" } else if m["problems"].is_null() { "ready" } else { "error" };
                        library::patch_meta(d, json!({ "status": st }))
                    } else { m }
                });
                ev.send("error", json!({ "text": e.to_string(), "meta": meta }));
            }
        }
    });
    Ok(info)
}

type JobErr = (GErr, Option<PathBuf>);

fn run_job(ev: &Ev, req: &JobReq, cancel: &Arc<AtomicBool>) -> Result<Value, JobErr> {
    let level = req.level.clone().unwrap_or_else(|| "standard".into());
    ev.send("start", json!({}));
    let mut rq = ev.base.lock().unwrap().clone();
    rq["text"] = json!(format!("request: {} (level {level})", req.prompt.trim()));
    ev.write_log(&rq);

    // ----- resolve the item (planning a new one first) -----
    let (kind, slug, dir) = if req.mode == "new" {
        ev.log("Working out what you want");
        let p = match plan(ev, cancel, &req.prompt, &req.kind, &level) {
            Ok(p) => p,
            Err(e @ (GErr::NoKey | GErr::Cancelled)) => return Err((e, None)),
            Err(e) => {
                // planning is a helper step: if Gemini stumbles here, build straight from the request instead of failing
                ev.warn(&format!("Planning didn't work ({e}); building straight from your words"));
                fallback_plan(&req.prompt, &req.kind)
            }
        };
        let kind = p.kind.clone();
        let slug = paths::slug_for(&kind, if p.subject.is_empty() { &req.prompt } else { &p.subject });
        let dir = paths::item_dir(&kind, &slug).ok_or((GErr::Other("bad name".into()), None))?;
        let _ = std::fs::create_dir_all(&dir);
        if kind != "project" {
            let page = read(&runtime().join(match kind.as_str() { "circuit" => "circuit/page.html", "diagram" => "diagram/page.html", _ => "page.html" }));
            let _ = std::fs::write(dir.join("index.html"), page);
        }
        let now = chrono::Utc::now().to_rfc3339();
        library::write_meta(&dir, &json!({
            "slug": slug, "kind": kind, "title": p.title, "subject": p.subject, "prompt": req.prompt.trim(), "brief": p.brief,
            "search": p.search, "level": level, "created": now, "updated": now, "status": "building", "engine": "gemini", "history": [],
        }));
        ev.set("kind", json!(kind));
        ev.set("slug", json!(slug));
        ev.send("planned", json!({ "title": p.title, "brief": p.brief }));
        ev.good(&format!("Planned: {} ({})", p.title, match kind.as_str() { "circuit" => "circuit", "diagram" => "diagram", "project" => "app", _ => "3D model" }));
        (kind, slug, dir)
    } else {
        let kind = req.kind.clone();
        let slug = req.slug.clone().unwrap_or_default();
        let dir = paths::item_dir(&kind, &slug).ok_or((GErr::Other("bad name".into()), None))?;
        (kind, slug, dir)
    };
    let d = Some(dir.clone());
    let _ = &slug;

    match req.mode.as_str() {
        "ask" => {
            let text = ask(ev, &kind, &dir, &req.prompt, cancel).map_err(|e| (e, d.clone()))?;
            let mut meta = library::read_meta(&dir).unwrap_or(json!({}));
            let mut chat = meta["chat"].as_array().cloned().unwrap_or_default();
            chat.push(json!({ "q": req.prompt, "a": text, "at": chrono::Utc::now().to_rfc3339() }));
            meta["chat"] = json!(chat);
            library::write_meta(&dir, &meta);
            Ok(json!({ "text": text }))
        }
        "real" => {
            let log = |k: &str, t: &str| match k { "good" => ev.good(t), "warn" => ev.warn(t), "photos" => ev.send("log", json!({ "text": t, "photos": true })), _ => ev.log(t) };
            let text = real_view(&log, &dir).map_err(|e| (e, d.clone()))?;
            let meta = library::patch_meta(&dir, json!({ "hasReal": true }));
            Ok(json!({ "text": text, "meta": meta }))
        }
        mode => {
            let mut meta = library::read_meta(&dir).unwrap_or(json!({}));
            if mode == "retry" {
                if meta["brief"].as_str().is_none() {
                    if let Ok(p) = plan(ev, cancel, meta["prompt"].as_str().unwrap_or(""), &kind, &level) { meta["brief"] = json!(p.brief); meta["search"] = p.search; meta["subject"] = json!(p.subject); }
                }
                library::write_meta(&dir, &meta);
            }
            library::patch_meta(&dir, json!({ "status": "building" }));
            let lvl = meta["level"].as_str().unwrap_or(&level).to_string();
            let first = first_message(&kind, mode, &meta, &dir, &req.prompt, &lvl);
            let b = build_loop(ev, &kind, &dir, first, cancel).map_err(|e| (e, d.clone()))?;
            let entry = paths::entry_file(&kind);
            let status = if !dir.join(entry).is_file() { "failed" } else if b.problems.is_empty() { "ready" } else { "error" };
            let mut patch = json!({ "status": status, "last_reply": b.reply, "engine": "gemini", "gemini_model": b.model,
                "problems": if b.problems.is_empty() { Value::Null } else { json!(b.problems) } });
            let title = match kind.as_str() {
                "project" => library::title_from_html(&dir),
                "circuit" => serde_json::from_str::<Value>(&read(&dir.join("circuit.json"))).ok().and_then(|v| v["title"].as_str().map(|s| s.to_string())),
                k => library::title_from_js(&dir, k),
            };
            if let Some(t) = title { patch["title"] = json!(strip_html(&t)); }
            if mode != "new" {
                let mut h = meta["history"].as_array().cloned().unwrap_or_default();
                h.push(json!({ "mode": mode, "prompt": req.prompt, "at": chrono::Utc::now().to_rfc3339() }));
                patch["history"] = json!(h);
            }
            let meta = library::patch_meta(&dir, patch);
            Ok(json!({ "text": b.reply, "problems": if b.problems.is_empty() { Value::Null } else { json!(b.problems) }, "meta": meta }))
        }
    }
}

// ---------- voice ----------

/// Clips made before 0.3 were asked for with this line in front of the text, and Gemini often read the line aloud too.
/// The text is now sent alone; this stays only to reuse the old clips that came out right.
const OLD_STYLE: &str = "Read this aloud like a calm, warm science-documentary narrator: unhurried, friendly and curious, with natural pauses. Read only the text:";

/// Too long for its text = something else was spoken as well.
fn right_length(wav_bytes: u64, text: &str) -> bool {
    let secs = wav_bytes as f64 / 48_000.0; // 24 kHz, 16 bit, mono
    secs <= text.chars().count() as f64 / 11.0 + 3.0
}

/// Narration audio for an item, cached in <item>/voice/<hash>.wav. Returns the URL path.
pub fn speak(kind: &str, slug: &str, text: &str) -> Result<String, String> {
    use std::hash::{Hash, Hasher};
    let dir = paths::item_dir(kind, slug).ok_or("bad name")?;
    let voice = crate::settings::get().get("voice").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or("Sulafat").to_string();
    let clip = |style: &str| {
        let mut h = std::collections::hash_map::DefaultHasher::new();
        (text, &voice, style).hash(&mut h);
        format!("{:016x}.wav", h.finish())
    };
    let name = clip("");
    let vd = dir.join("voice");
    let file = vd.join(&name);
    // the page asks for a clip and prefetches it at the same time: only one request may go to Gemini
    static BUSY: OnceLock<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>> = OnceLock::new();
    let gate = BUSY.get_or_init(Default::default).lock().unwrap().entry(file.clone()).or_default().clone();
    let _one = gate.lock().unwrap_or_else(|p| p.into_inner());
    let old = vd.join(clip(OLD_STYLE));
    if !file.is_file() && old.metadata().map(|m| right_length(m.len(), text)).unwrap_or(false) {
        let _ = std::fs::rename(&old, &file);
    }
    if !file.is_file() {
        let _ = std::fs::remove_file(&old);
        let wav = gemini::tts(text, &voice).map_err(|e| e.to_string())?;
        let _ = std::fs::create_dir_all(&vd);
        std::fs::write(&file, wav).map_err(|e| e.to_string())?;
    }
    Ok(format!("/{}/{slug}/voice/{name}", paths::kind_folder(kind)))
}

/// Narration for a whole tour. All stages are spoken in ONE take and cut apart at the pauses: asked for one by one, the
/// same voice comes out with another pitch and mood every time (and each piece costs one of the few free requests a day).
/// Returns one URL path per text, or an error; never a mixture.
pub fn speak_set(kind: &str, slug: &str, texts: &[String]) -> Result<Vec<String>, String> {
    use std::hash::{Hash, Hasher};
    if texts.is_empty() { return Ok(vec![]); }
    let dir = paths::item_dir(kind, slug).ok_or("bad name")?;
    let voice = crate::settings::get().get("voice").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).unwrap_or("Sulafat").to_string();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    (texts, &voice, "one take").hash(&mut h);
    let id = format!("{:016x}", h.finish());
    let vd = dir.join("voice");
    let files: Vec<String> = (0..texts.len()).map(|i| format!("tour-{id}-{}.wav", i + 1)).collect();
    // the page asks again when the user presses Voice: only one request may go to Gemini
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|p| p.into_inner());
    if !files.iter().all(|f| vd.join(f).is_file()) {
        let wav = gemini::tts_within(&texts.join("\n\n"), &voice, 120).map_err(|e| e.to_string())?;
        let (pcm, rate) = pcm_of(&wav).ok_or("unreadable audio")?;
        let cuts = cut_at_pauses(&pcm, rate, texts).ok_or("could not tell the stages apart")?;
        let _ = std::fs::create_dir_all(&vd);
        for (f, (a, b)) in files.iter().zip(&cuts) {
            let bytes: Vec<u8> = pcm[*a..*b].iter().flat_map(|s| s.to_le_bytes()).collect();
            std::fs::write(vd.join(f), gemini::wav(&bytes, rate)).map_err(|e| e.to_string())?;
        }
    }
    Ok(files.iter().map(|f| format!("/{}/{slug}/voice/{f}", paths::kind_folder(kind))).collect())
}

/// The samples and rate of a 16-bit mono WAV.
fn pcm_of(wav: &[u8]) -> Option<(Vec<i16>, u32)> {
    let rate = u32::from_le_bytes(wav.get(24..28)?.try_into().ok()?);
    let at = wav.windows(4).position(|w| w == b"data")? + 8;
    Some((wav.get(at..)?.chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]])).collect(), rate))
}

/// Finds where each text starts and ends in one recording of all of them: the breaks between paragraphs are long pauses
/// close to where the length of the text says they should be.
fn cut_at_pauses(pcm: &[i16], rate: u32, texts: &[String]) -> Option<Vec<(usize, usize)>> {
    let hop = rate as usize / 100; // 10 ms
    let rms: Vec<f64> = pcm.chunks(hop).map(|c| (c.iter().map(|s| (*s as f64).powi(2)).sum::<f64>() / c.len() as f64).sqrt()).collect();
    let mut sorted = rms.clone();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let loud = *sorted.get(sorted.len() * 9 / 10)?;
    let quiet = (loud * 0.05).max(sorted[sorted.len() / 50] * 2.0).min(loud * 0.2);
    let first = rms.iter().position(|r| *r > quiet)?;
    let last = rms.iter().rposition(|r| *r > quiet)?;
    // every pause of 0.15 s or more: (start, end) in hops
    let mut pauses = vec![];
    let mut from = None;
    for (i, r) in rms.iter().enumerate().take(last + 1).skip(first) {
        match (*r <= quiet, from) {
            (true, None) => from = Some(i),
            (false, Some(a)) => { if i - a >= 15 { pauses.push((a, i)); } from = None; }
            _ => {}
        }
    }
    let len: Vec<f64> = texts.iter().map(|t| t.chars().count() as f64 + 6.0).collect();
    let total: f64 = len.iter().sum();
    let n = texts.len() - 1;
    // best[k][p]: the best score with break k at pause p, breaks in order
    let mut best = vec![vec![(f64::MIN, 0usize); pauses.len()]; n];
    let mut said = 0.0;
    for k in 0..n {
        said += len[k];
        let expect = first as f64 + (last - first) as f64 * said / total;
        for (p, (a, b)) in pauses.iter().enumerate() {
            let off = ((a + b) as f64 / 2.0 - expect).abs() / 100.0;
            let score = ((b - a) as f64 / 100.0).min(1.6) - 0.12 * off;
            let before = if k == 0 { Some((0.0, 0)) } else { (0..p).map(|q| (best[k - 1][q].0, q)).max_by(|x, y| x.0.total_cmp(&y.0)) };
            if let Some((s, q)) = before { if s > f64::MIN { best[k][p] = (s + score, q); } }
        }
    }
    let mut at = vec![];
    if n > 0 {
        let mut p = (0..pauses.len()).max_by(|a, b| best[n - 1][*a].0.total_cmp(&best[n - 1][*b].0)).filter(|p| best[n - 1][*p].0 > f64::MIN)?;
        for k in (0..n).rev() { at.push(pauses[p]); p = best[k][p].1; }
        at.reverse();
    }
    let mut out = vec![];
    let mut start = first;
    for k in 0..=n {
        let end = if k < n { at[k].0 } else { last + 1 };
        // speech runs at 9 to 24 letters a second: anything else means the cut is wrong
        let pace = texts[k].chars().count() as f64 / ((end.checked_sub(start)?) as f64 / 100.0);
        if !(7.0..30.0).contains(&pace) { return None; }
        out.push((start.saturating_sub(6) * hop, ((end + 20) * hop).min(pcm.len())));
        if k < n { start = at[k].1; }
    }
    Some(out)
}

/// A short voice sample for Settings, made once per voice and kept in data/models/_voice (instant after that).
pub fn voice_sample(voice: &str) -> Result<String, String> {
    const SAMPLE: &str = "Here's how an engine turns fuel into motion.";
    let voice: String = voice.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    if voice.is_empty() { return Err("no voice".into()); }
    let d = paths::get().data.join("models").join("_voice");
    let name = format!("{}-3.wav", voice.to_lowercase());
    let file = d.join(&name);
    let old = d.join(format!("{}-2.wav", voice.to_lowercase()));
    if !file.is_file() && old.metadata().map(|m| right_length(m.len(), SAMPLE)).unwrap_or(false) {
        let _ = std::fs::rename(&old, &file);
    }
    if !file.is_file() {
        let wav = gemini::tts(SAMPLE, &voice).map_err(|e| e.to_string())?;
        let _ = std::fs::create_dir_all(&d);
        std::fs::write(&file, wav).map_err(|e| e.to_string())?;
    }
    Ok(format!("/models/_voice/{name}"))
}

#[cfg(test)]
mod live {
    //! Tests that use the network and the user's own key. Run by name: `cargo test real_photos -- --ignored --nocapture`
    use super::*;

    /// Changes a copy of a web app (env SLUG, TEXT) through the whole build loop. The item itself is not touched.
    /// The reviewer alone, on diagrams that are there: SLUGS=how-a-cache-works,...
    #[test]
    #[ignore]
    fn review() {
        paths::init(None);
        let ev = Ev { app: None, base: Arc::new(Mutex::new(json!({}))) };
        for slug in std::env::var("SLUGS").unwrap().split(',') {
            let dir = paths::kind_dir("diagram").join(slug);
            let (_, out) = run_node(&runtime().join("diagram").join("check.mjs"), &["diagram.js", "--story"], &dir, Some("CHECK OK"));
            let story = out.split_once("STORY\n").and_then(|x| x.1.split_once("\nEND OF STORY")).map(|x| x.0).unwrap_or("");
            let brief = library::read_meta(&dir).unwrap_or_default()["brief"].as_str().unwrap_or("").to_string();
            let r = second_look(&ev, &brief, &read(&dir.join("diagram.js")), story, &Arc::new(AtomicBool::new(false)));
            println!("=== {slug}\n{}", match r { Ok(f) if f.is_empty() => "nothing found".into(), Ok(f) => f, Err(e) => format!("failed: {e}") });
        }
    }

    #[test]
    #[ignore]
    fn refine_app() {
        paths::init(None);
        let slug = std::env::var("SLUG").unwrap();
        let src = paths::item_dir("project", &slug).unwrap();
        let dir = std::env::temp_dir().join(format!("workshop-refine-{slug}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for e in std::fs::read_dir(&src).unwrap().flatten().filter(|e| e.path().is_file()) {
            std::fs::copy(e.path(), dir.join(e.file_name())).unwrap();
        }
        let ev = Ev { app: None, base: Arc::new(Mutex::new(json!({}))) };
        let meta = library::read_meta(&dir).unwrap();
        let first = first_message("project", "refine", &meta, &dir, &std::env::var("TEXT").unwrap(), "standard");
        match build_loop(&ev, "project", &dir, first, &Arc::new(AtomicBool::new(false))) {
            Ok(b) => println!("{} problems: {:?} in {}", b.reply, b.problems, dir.display()),
            Err(e) => println!("error: {e}"),
        }
    }

    /// Plans and builds a diagram from TEXT (a few words) into OUT, the way the app does it.
    #[test]
    #[ignore]
    fn diagram() {
        paths::init(None);
        let text = std::env::var("TEXT").unwrap();
        let dir = PathBuf::from(std::env::var("OUT").unwrap());
        std::fs::create_dir_all(&dir).unwrap();
        let ev = Ev { app: None, base: Arc::new(Mutex::new(json!({}))) };
        let p = match plan(&ev, &Arc::new(AtomicBool::new(false)), &text, "diagram", "standard") { Ok(p) => p, Err(e) => { println!("planning failed: {e}"); fallback_plan(&text, "diagram") } };
        println!("planned {}: {}\n{}", p.kind, p.title, p.brief);
        let _ = std::fs::write(dir.join("index.html"), read(&runtime().join("diagram").join("page.html")));
        let first = first_message("diagram", "new", &json!({ "brief": p.brief }), &dir, &text, "standard");
        match build_loop(&ev, "diagram", &dir, first, &Arc::new(AtomicBool::new(false))) {
            Ok(b) => println!("{} by {} problems: {:?} in {}", b.reply, b.model, b.problems, dir.display()),
            Err(e) => println!("error: {e}"),
        }
    }

    #[test]
    #[ignore]
    fn real_photos() {
        paths::init(None);
        for slug in std::env::var("SLUGS").unwrap_or("turbocharger".into()).split(',') {
            let dir = paths::item_dir("model", slug).unwrap();
            let t = std::time::Instant::now();
            let r = real_view(&|k, m| println!("  [{k}] {m}"), &dir);
            println!("{slug}: {:?} in {:?}", r.map_err(|e| e.to_string()), t.elapsed());
        }
    }

    #[test]
    #[ignore]
    fn narration() {
        paths::init(None);
        let text = "Intake. The piston slides down and the intake valve opens, so fresh air and fuel are pulled into the cylinder.";
        let t = std::time::Instant::now();
        match gemini::tts(text, "Sulafat") {
            Ok(w) => { std::fs::write(std::env::var("OUT").unwrap(), &w).unwrap(); println!("spoke {} bytes in {:?}", w.len(), t.elapsed()); }
            Err(e) => println!("spoke failed {e} in {:?}", t.elapsed()),
        }
    }

    /// Asks Gemini what it hears in WAVS (comma separated), to check a recording from runtime/sounds by ear.
    #[test]
    #[ignore]
    fn listen() {
        paths::init(None);
        for f in std::env::var("WAVS").unwrap().split(',') {
            println!("{f}: {:?}", gemini::hear(&std::fs::read(f).unwrap()).map_err(|e| e.to_string()));
        }
    }

    /// One take for a whole tour: SLUG, prints the clips (check them with `listen` or by transcribing them).
    #[test]
    #[ignore]
    fn tour() {
        paths::init(None);
        let slug = std::env::var("SLUG").unwrap();
        let texts: Vec<String> = std::fs::read_to_string(std::env::var("TEXTS").unwrap()).unwrap().lines().map(|l| l.to_string()).collect();
        let t = std::time::Instant::now();
        match speak_set("model", &slug, &texts) {
            Ok(u) => for (u, x) in u.iter().zip(&texts) {
                let f = paths::item_dir("model", &slug).unwrap().join("voice").join(u.rsplit('/').next().unwrap());
                println!("{:?} {u}\n   want: {x}\n   said: {:?}", t.elapsed(), gemini::transcribe(&std::fs::read(f).unwrap(), "audio/wav").map_err(|e| e.to_string()));
            },
            Err(e) => println!("tour failed: {e} in {:?}", t.elapsed()),
        }
    }

    #[test]
    #[ignore]
    fn dictation() {
        paths::init(None);
        let f = std::env::var("WAV").unwrap();
        let mime = if f.ends_with("webm") { "audio/webm" } else { "audio/wav" };
        let t = std::time::Instant::now();
        println!("heard {:?} in {:?}", gemini::transcribe(&std::fs::read(&f).unwrap(), mime).map_err(|e| e.to_string()), t.elapsed());
    }
}

#[cfg(test)]
mod replies {
    use super::*;

    #[test]
    fn code_is_found_and_odd_replies_do_not_crash() {
        assert_eq!(code_block("Here:\n```js\nlet a = 1;\n```\nDone.", &["js"]), "let a = 1;");
        assert_eq!(code_block("{\"a\":1}", &["json"]), "{\"a\":1}");
        for odd in ["```", "text ```", "```é", "```js\nlet a", "```js\nlet a = 1;\n```\n```"] {
            code_block(odd, &["js"]);
        }
        assert_eq!(code_block("```js\nlet a = 1;\n```\n```", &["js"]), "let a = 1;");
    }

    #[test]
    fn files_are_split_and_odd_names_refused() {
        let f = parse_files("=== FILE: index.html ===\n<p>a\n=== END ===\n=== FILE: js/app.js ===\nlet b;\n=== END ===");
        assert_eq!(f, vec![("index.html".to_string(), "<p>a".to_string()), ("js/app.js".into(), "let b;".into())]);
        assert_eq!(parse_files("=== FILE: a.js ===\nx=== END ===é").len(), 1);
        assert!(parse_files("=== FILE: ../x.js ===\nx\n=== END ===\n=== FILE: C:/x.js ===\nx\n=== END ===").is_empty());
    }
}

#[cfg(test)]
mod cut_off {
    //! What happens when Gemini stops in the middle of a file, with a stand-in for Gemini.
    use super::*;

    const HALF: &str = "=== FILE: index.html ===\n<!doctype html><html><body><script>\nconst BOOKS = [\"Once up";
    const WHOLE: &str = "=== FILE: index.html ===\n<!doctype html><html><head><title>New</title></head><body><script>\nlet a = 1;\n</script></body></html>\n=== END ===";

    /// Runs a build over an app that works, with these replies; returns the result, the page left on disk and the requests.
    fn run(replies: &[(&str, &str)]) -> (Result<Built, GErr>, String, Vec<Value>) { run_kind("project", replies) }

    fn run_kind(kind: &str, replies: &[(&str, &str)]) -> (Result<Built, GErr>, String, Vec<Value>) {
        static ONE: Mutex<()> = Mutex::new(()); // there is one stand-in for all tests
        let _one = ONE.lock().unwrap_or_else(|p| p.into_inner());
        paths::init(None);
        let server = Arc::new(tiny_http::Server::http("127.0.0.1:0").unwrap());
        let url = format!("http://{}", server.server_addr().to_ip().unwrap());
        *gemini::STAND_IN.lock().unwrap() = Some(url);
        let asked = Arc::new(Mutex::new(vec![]));
        let (s, a) = (server.clone(), asked.clone());
        // "BUSY": every model answers 503 once
        let replies: Vec<(u16, String)> = replies.iter().flat_map(|(text, finish)| {
            if *finish == "BUSY" { return vec![(503, r#"{"error":{"message":"high demand"}}"#.to_string()); gemini::text_models().len()]; }
            let mut c = json!({ "content": { "parts": [{ "text": text }] } });
            if !finish.is_empty() { c["finishReason"] = json!(finish); }
            vec![(200, format!("data: {}\n\n", json!({ "candidates": [c] })))]
        }).collect();
        let t = std::thread::spawn(move || {
            for (code, r) in replies {
                let Ok(mut q) = s.recv() else { return };
                let mut b = String::new();
                q.as_reader().read_to_string(&mut b).unwrap();
                a.lock().unwrap().push(serde_json::from_str(&b).unwrap());
                q.respond(tiny_http::Response::from_string(r).with_status_code(code)).unwrap();
            }
        });
        let dir = std::env::temp_dir().join(format!("workshop-cut-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let entry = dir.join(paths::entry_file(kind));
        std::fs::write(&entry, "<p>old").unwrap();
        let ev = Ev { app: None, base: Arc::new(Mutex::new(json!({}))) };
        let r = build_loop(&ev, kind, &dir, "change it".into(), &Arc::new(AtomicBool::new(false)));
        server.unblock();
        t.join().unwrap();
        *gemini::STAND_IN.lock().unwrap() = None;
        let page = read(&entry);
        let _ = std::fs::remove_dir_all(&dir);
        let asked = asked.lock().unwrap().clone();
        (r, page, asked)
    }

    #[test]
    fn a_diagram_gets_a_second_look() {
        paths::init(None);
        let example = read(&runtime().join("diagram").join("examples").join("cache.js"));
        let good = format!("```js\n{example}\n```");
        let better = good.replace("decides what to forget", "chooses what to forget");
        let broken = good.replace("simulate(c) {", "simulate(c) { return [];");
        let found = r#"{"problems":[{"what":"A hit does not take 1 ns.","fix":"Use 2."}]}"#;

        // nothing found: one review, and it is done
        let (r, page, asked) = run_kind("diagram", &[(&good, "STOP"), (r#"{"problems":[]}"#, "STOP")]);
        assert_eq!(r.ok().unwrap().problems, "");
        assert_eq!(asked.len(), 2);
        assert!(page.contains("decides what to forget"));
        // the reviewer sees the file and the steps, but not the conversation of the builder
        let seen = asked[1]["contents"][0]["parts"][0]["text"].as_str().unwrap().to_string();
        assert!(seen.contains("simulate(c)") && seen.contains("No room for D, so B is dropped."));
        assert_eq!(asked[1]["contents"].as_array().unwrap().len(), 1);

        // a mistake: it goes back to the builder, and there is no second review
        let (r, page, asked) = run_kind("diagram", &[(&good, "STOP"), (found, "STOP"), (&better, "STOP")]);
        assert_eq!(r.ok().unwrap().problems, "");
        assert_eq!(asked.len(), 3);
        assert!(asked[2]["contents"][2]["parts"][0]["text"].as_str().unwrap().contains("A hit does not take 1 ns."));
        assert!(page.contains("chooses what to forget"));

        // the corrections never run: the version that did is kept, with the mistakes named
        let (r, page, _) = run_kind("diagram", &[(&good, "STOP"), (found, "STOP"), (&broken, "STOP"), (&broken, "STOP"), (&broken, "STOP")]);
        assert!(r.ok().unwrap().problems.contains("A hit does not take 1 ns."));
        assert!(page.contains("decides what to forget") && !page.contains("return [];"));

        // it only runs at the last repair: it is reviewed all the same, and there is room to put the mistake right
        let late = [(broken.as_str(), "STOP"); FIX_ROUNDS];
        let (r, _, asked) = run_kind("diagram", &[&late[..], &[(&good, "STOP"), (r#"{"problems":[]}"#, "STOP")]].concat());
        assert_eq!(r.ok().unwrap().problems, "");
        assert_eq!(asked.len(), FIX_ROUNDS + 2);
        let (r, page, asked) = run_kind("diagram", &[&late[..], &[(&good, "STOP"), (found, "STOP"), (&broken, "STOP"), (&better, "STOP")]].concat());
        assert_eq!(r.ok().unwrap().problems, "");
        assert_eq!(asked.len(), FIX_ROUNDS + 4);
        assert!(page.contains("chooses what to forget"));
        // and it still ends when those tries fail too
        let (r, page, asked) = run_kind("diagram", &[&late[..], &[(&good, "STOP"), (found, "STOP"), (&broken, "STOP"), (&broken, "STOP")]].concat());
        assert!(r.ok().unwrap().problems.contains("A hit does not take 1 ns."));
        assert_eq!(asked.len(), FIX_ROUNDS + 4);
        assert!(page.contains("decides what to forget") && !page.contains("return [];"));

        // Gemini stops working during the corrections: the same
        let (r, page, _) = run_kind("diagram", &[(&good, "STOP"), (found, "STOP"), (HALF, "SAFETY"), (HALF, "SAFETY"), (HALF, "SAFETY")]);
        assert!(r.ok().unwrap().problems.contains("A hit does not take 1 ns."));
        assert!(page.contains("decides what to forget"));
    }

    #[test]
    fn a_busy_gemini_is_asked_again() {
        paths::init(None);
        let n = gemini::text_models().len();
        // busy twice, then it answers
        let (r, page, asked) = run(&[("", "BUSY"), ("", "BUSY"), (WHOLE, "STOP")]);
        assert_eq!(r.ok().unwrap().problems, "");
        assert_eq!(asked.len(), 2 * n + 1);
        assert!(page.contains("New"));
        // busy all the time: it stops in the end, and the old file stays
        let (r, page, asked) = run(&[("", "BUSY"); 4]);
        assert!(r.is_err());
        assert_eq!(asked.len(), 4 * n);
        assert_eq!(page, "<p>old");
    }

    #[test]
    fn half_a_file_is_never_kept() {
        // cut off twice, then whole: the whole one is kept, and Gemini was told why
        let (r, page, asked) = run(&[(HALF, "RECITATION"), (HALF, ""), (WHOLE, "STOP")]);
        assert_eq!(r.ok().unwrap().problems, "");
        assert!(page.contains("<title>New</title>"));
        assert_eq!(asked.len(), 3);
        assert!(asked[1]["contents"][0]["parts"][1]["text"].as_str().unwrap().contains("published text"));
        assert_eq!(asked[2]["contents"][0]["parts"].as_array().unwrap().len(), 2);

        // always cut off: an error, and the app that worked is still there
        let (r, page, _) = run(&[(HALF, "RECITATION"); FIX_ROUNDS + 1]);
        assert!(r.err().unwrap().to_string().contains("Nothing was changed"));
        assert_eq!(page, "<p>old");

        // half a file that Gemini calls finished is caught by the checker
        let (r, page, asked) = run(&[(HALF, "STOP"), (WHOLE, "STOP")]);
        assert_eq!(r.ok().unwrap().problems, "");
        assert!(page.contains("<title>New</title>"));
        assert!(asked[1]["contents"][2]["parts"][0]["text"].as_str().unwrap().contains("cut off"));
    }
}

#[cfg(test)]
mod locked {
    use super::*;

    #[test]
    fn code_from_gemini_cannot_reach_other_files() {
        paths::init(None);
        let (Some(n), dir) = (node(), std::env::temp_dir().join(format!("workshop-locked-{}", std::process::id()))) else { return };
        let item = dir.join("item");
        std::fs::create_dir_all(&item).unwrap();
        std::fs::write(dir.join("secret.txt"), "SECRET").unwrap();
        std::fs::write(item.join("model.js"), "import fs from 'node:fs';\nlet s; try { s = fs.readFileSync('../secret.txt', 'utf8'); } catch (e) { s = e.code; }\nconsole.log('GOT ' + s + ' ' + process.env.GEMINI_API_KEY);\nexport default {};\n").unwrap();
        std::fs::copy(runtime().join("examples").join("engine.js"), item.join("engine.js")).unwrap();
        std::fs::copy(runtime().join("diagram").join("examples").join("cache.js"), item.join("diagram.js")).unwrap();
        let locks = !locked_in(&n, &item).is_empty();
        let (_, out) = run_node(&runtime().join("check.mjs"), &["model.js"], &item, None);
        let good = [run_node(&runtime().join("check.mjs"), &["engine.js"], &item, Some("CHECK OK")),
                    run_node(&runtime().join("diagram").join("check.mjs"), &["diagram.js", "--story"], &item, Some("CHECK OK"))];
        std::fs::remove_dir_all(&dir).unwrap();
        if locks { assert!(out.contains("GOT ERR_ACCESS_DENIED undefined"), "{out}"); }
        for (ok, out) in good { assert!(ok, "{out}"); }
    }

    #[test]
    fn versions_and_paths() {
        for (v, can) in [("v26.13.1", true), ("v24.0.0", true), ("v23.4.0", false), ("v22.13.0", true), ("v22.12.0", false), ("v20.18.0", false), ("", false)] {
            assert_eq!(can_lock(v), can, "{v}");
        }
        assert_eq!(short_path(Path::new(r"\\?\C:\a b\runtime")), r"C:\a b\runtime");
        assert_eq!(short_path(Path::new(r"\\?\UNC\pc\x")), r"\\?\UNC\pc\x");
        assert_eq!(short_path(Path::new(r"D:\x")), r"D:\x");
    }
}
