//! Google Gemini over its REST API, with the user's own (free) API key from aistudio.google.com.
//! Text is streamed (server-sent events) so the UI can show progress; speech and transcription
//! use the free TTS model and a flash model. No Claude anywhere.

use crate::settings;
use base64::Engine as _;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

const API: &str = "https://generativelanguage.googleapis.com/v1beta/models";
/// Tried in order after the model chosen in Settings. All have a free tier.
const TEXT_MODELS: &[&str] = &["gemini-flash-latest", "gemini-3.8-flash", "gemini-2.5-flash", "gemini-flash-lite-latest"];
const TTS_MODELS: &[&str] = &["gemini-3.8-flash-tts", "gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts"];

/// Tests can put a stand-in for Gemini here (it never gets the real key).
#[cfg(test)]
pub static STAND_IN: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

fn api() -> String {
    #[cfg(test)]
    if let Some(u) = STAND_IN.lock().unwrap().clone() {
        return u;
    }
    API.to_string()
}

pub fn key() -> Option<String> {
    #[cfg(test)]
    if STAND_IN.lock().unwrap().is_some() {
        return Some("test".into());
    }
    settings::key().or_else(|| std::env::var("GEMINI_API_KEY").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
}

fn agent() -> ureq::Agent {
    agent_with(240)
}

fn agent_with(read_secs: u64) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(read_secs))
        .user_agent(concat!("Workshop/", env!("CARGO_PKG_VERSION"), " (desktop app)"))
        .build()
}

pub fn text_models() -> Vec<String> {
    let mut v: Vec<String> = vec![];
    if let Some(m) = settings::get().get("gemini_model").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        v.push(m.to_string());
    }
    for m in TEXT_MODELS {
        if !v.iter().any(|x| x == m) {
            v.push(m.to_string());
        }
    }
    v
}

#[derive(Debug)]
pub enum GErr {
    NoKey,
    Quota(String),
    Cancelled,
    Other(String),
}

impl GErr {
    /// Gemini itself is struggling: the same request may well work a little later.
    pub fn busy(&self) -> bool {
        matches!(self, GErr::Other(m) if transient(m) || m.contains("high demand"))
    }
}

/// Between two models after temporary trouble.
const BREATH: Duration = Duration::from_millis(if cfg!(test) { 1 } else { 2000 });

impl std::fmt::Display for GErr {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            GErr::NoKey => write!(f, "No Gemini API key yet. Open Settings and paste your free key from aistudio.google.com/apikey."),
            GErr::Quota(m) => write!(f, "Gemini's free limit was reached for now. Wait a minute and try again. ({m})"),
            GErr::Cancelled => write!(f, "Cancelled."),
            GErr::Other(m) => write!(f, "{m}"),
        }
    }
}

/// Error texts end up on screen and in data/logs: the key must never be in one.
fn without_key(m: String) -> String {
    match key() { Some(k) if k.len() >= 16 => m.replace(&k, "(key)"), _ => m }
}

fn api_error(e: ureq::Error) -> GErr {
    match e {
        ureq::Error::Status(code, r) => {
            let body = r.into_string().unwrap_or_default();
            let msg = serde_json::from_str::<Value>(&body).ok().and_then(|v| v["error"]["message"].as_str().map(|s| s.to_string())).unwrap_or(body);
            let short: String = without_key(msg).chars().take(300).collect();
            if code == 429 { GErr::Quota(short) } else if code == 400 && short.contains("API key") { GErr::Other("Gemini rejected the API key. Check it in Settings.".into()) } else { GErr::Other(format!("Gemini error {code}: {short}")) }
        }
        ureq::Error::Transport(t) => GErr::Other(without_key(format!("Could not reach Gemini: {t}"))),
    }
}

/// Errors worth trying again with the next model.
fn transient(m: &str) -> bool {
    let m = m.to_lowercase();
    ["404", "not found", "500", "502", "503", "504", "overloaded", "unavailable", "internal", "deadline", "timed out", "timeout",
     "could not reach", "connection", "reset", "stream broke"].iter().any(|k| m.contains(k))
}

pub struct Gen<'a> {
    pub system: &'a str,
    pub contents: Vec<Value>,
    pub json: bool,
    pub temperature: f32,
    /// Seconds without a byte before the next model is tried.
    pub patience: u64,
    /// Tokens it may think before it answers (0: as the model likes, which for the small ones is hardly at all).
    pub think: u32,
}

pub struct Reply {
    pub text: String,
    pub model: String,
    /// Why Gemini stopped before the end (RECITATION, MAX_TOKENS, SAFETY...). None: the text is complete.
    pub cut: Option<String>,
}

/// None when the reply was finished normally, otherwise the reason it was not.
fn cut_reason(finish: &str) -> Option<String> {
    match finish {
        "STOP" => None,
        "" => Some("CONNECTION_ENDED".into()), // the last piece always carries a reason, so this stream was dropped
        f => Some(f.to_string()),
    }
}

/// Streams one generation. `on_delta` gets each text piece. Falls back across free models on quota/404 errors.
/// The reply can be cut off: check `cut` before using the text as a complete file.
pub fn generate(g: &Gen, cancel: &Arc<AtomicBool>, on_delta: impl FnMut(&str)) -> Result<Reply, GErr> {
    generate_with(text_models(), g, cancel, on_delta)
}

fn generate_with(models: Vec<String>, g: &Gen, cancel: &Arc<AtomicBool>, mut on_delta: impl FnMut(&str)) -> Result<Reply, GErr> {
    let k = key().ok_or(GErr::NoKey)?;
    let mut cfg = json!({ "temperature": g.temperature, "maxOutputTokens": 65536 });
    if g.json {
        cfg["responseMimeType"] = json!("application/json");
    }
    if g.think > 0 {
        cfg["thinkingConfig"] = json!({ "thinkingBudget": g.think });
    }
    let mut body = json!({ "contents": g.contents, "generationConfig": cfg });
    if !g.system.is_empty() {
        body["systemInstruction"] = json!({ "parts": [{ "text": g.system }] });
    }
    let mut last = GErr::Other("no model answered".into());
    for model in models {
        if cancel.load(Ordering::Relaxed) {
            return Err(GErr::Cancelled);
        }
        let url = format!("{}/{model}:streamGenerateContent?alt=sse", api());
        let resp = agent_with(g.patience).post(&url).set("x-goog-api-key", &k).send_json(body.clone());
        let resp = match resp {
            Ok(r) => r,
            Err(e) => {
                let err = api_error(e);
                // try the next free model on quota or unknown model; anything else is final
                // and on temporary trouble (overloaded 503, 500, timeouts, dropped connections)
                match &err {
                    GErr::Quota(_) => { last = err; continue; }
                    GErr::Other(m) if transient(m) || (g.think > 0 && m.to_lowercase().contains("thinking")) => { last = err; std::thread::sleep(BREATH); continue; }
                    _ => return Err(err),
                }
            }
        };
        let mut out = String::new();
        let mut finish = String::new();
        let mut broke: Option<String> = None;
        for line in BufReader::new(resp.into_reader()).lines() {
            if cancel.load(Ordering::Relaxed) {
                return Err(GErr::Cancelled);
            }
            let line = match line {
                Ok(l) => l,
                Err(e) => { broke = Some(format!("Gemini ({model}) stream broke: {e}")); break; }
            };
            let Some(data) = line.strip_prefix("data: ") else { continue };
            let Ok(v) = serde_json::from_str::<Value>(data) else { continue };
            if let Some(e) = v.get("error") {
                let m = format!("Gemini ({model}): {}", e["message"].as_str().unwrap_or("error"));
                if e["code"].as_i64() == Some(429) || transient(&m) || matches!(e["code"].as_i64(), Some(500 | 503)) { broke = Some(m); break; }
                return Err(GErr::Other(m));
            }
            let c = &v["candidates"][0];
            if let Some(parts) = c["content"]["parts"].as_array() {
                for p in parts {
                    if p["thought"].as_bool() == Some(true) {
                        continue;
                    }
                    if let Some(t) = p["text"].as_str() {
                        out.push_str(t);
                        on_delta(t);
                    }
                }
            }
            if let Some(f) = c["finishReason"].as_str() {
                finish = f.to_string();
            }
        }
        if let Some(m) = broke {
            // a half-finished answer is useless: try the next model from the start
            last = GErr::Other(m);
            std::thread::sleep(BREATH);
            continue;
        }
        if out.trim().is_empty() {
            last = GErr::Other(format!("Gemini ({model}) returned nothing{}", if finish.is_empty() { String::new() } else { format!(" ({finish})") }));
            continue;
        }
        return Ok(Reply { text: out, model, cut: cut_reason(&finish) });
    }
    Err(last)
}

/// One short, non-streamed call (planner, part finder). Returns the text.
pub fn once(system: &str, parts: Vec<Value>, json_out: bool) -> Result<String, GErr> {
    let never = Arc::new(AtomicBool::new(false));
    generate(&Gen { system, contents: vec![json!({ "role": "user", "parts": parts })], json: json_out, temperature: 0.4, patience: 90, think: 0 }, &never, |_| {}).map(|r| r.text)
}

/// Like `once`, but the small fast model goes first: for simple choices where waiting is worse than nuance.
pub fn quick(system: &str, parts: Vec<Value>, json_out: bool) -> Result<String, GErr> {
    let never = Arc::new(AtomicBool::new(false));
    let g = Gen { system, contents: vec![json!({ "role": "user", "parts": parts })], json: json_out, temperature: 0.2, patience: 30, think: 0 };
    let mut models = vec!["gemini-flash-lite-latest".to_string()];
    models.extend(text_models().into_iter().filter(|m| m != "gemini-flash-lite-latest"));
    generate_with(models, &g, &never, |_| {}).map(|r| r.text)
}

pub fn text_part(s: &str) -> Value {
    json!({ "text": s })
}

pub fn inline_part(mime: &str, bytes: &[u8]) -> Value {
    json!({ "inlineData": { "mimeType": mime, "data": base64::engine::general_purpose::STANDARD.encode(bytes) } })
}

/// Speech from text with a natural voice. Returns WAV bytes. Only the words to be spoken are sent: any
/// instruction put in front of them ("read this calmly") may be read aloud as well.
pub fn tts(text: &str, voice: &str) -> Result<Vec<u8>, GErr> {
    tts_within(text, voice, 45)
}

/// `secs`: how long to wait for one model (a whole tour takes longer to speak than a sentence).
pub fn tts_within(text: &str, voice: &str, secs: u64) -> Result<Vec<u8>, GErr> {
    let k = key().ok_or(GErr::NoKey)?;
    let body = json!({
        "contents": [{ "parts": [{ "text": text }] }],
        "generationConfig": { "responseModalities": ["AUDIO"], "speechConfig": { "voiceConfig": { "prebuiltVoiceConfig": { "voiceName": voice } } } }
    });
    let mut last = GErr::Other("no speech model answered".into());
    for model in TTS_MODELS {
        let url = format!("{}/{model}:generateContent", api());
        match agent_with(secs).post(&url).set("x-goog-api-key", &k).send_json(body.clone()) {
            Ok(r) => {
                let v: Value = r.into_json().map_err(|e| GErr::Other(e.to_string()))?;
                let d = &v["candidates"][0]["content"]["parts"][0]["inlineData"];
                let (Some(mime), Some(b64)) = (d["mimeType"].as_str(), d["data"].as_str()) else {
                    last = GErr::Other(format!("{model} returned no audio"));
                    continue;
                };
                let raw = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| GErr::Other(e.to_string()))?;
                if raw.starts_with(b"RIFF") {
                    return Ok(raw);
                }
                let rate = mime.split("rate=").nth(1).and_then(|r| r.split(';').next()).and_then(|r| r.trim().parse().ok()).unwrap_or(24000u32);
                return Ok(wav(&raw, rate));
            }
            Err(e) => {
                last = api_error(e);
                continue;
            }
        }
    }
    Err(last)
}

/// 16-bit mono PCM -> WAV.
pub fn wav(pcm: &[u8], rate: u32) -> Vec<u8> {
    let mut w = Vec::with_capacity(pcm.len() + 44);
    let len = pcm.len() as u32;
    w.extend_from_slice(b"RIFF");
    w.extend_from_slice(&(36 + len).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt ");
    w.extend_from_slice(&16u32.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes());
    w.extend_from_slice(&rate.to_le_bytes());
    w.extend_from_slice(&(rate * 2).to_le_bytes());
    w.extend_from_slice(&2u16.to_le_bytes());
    w.extend_from_slice(&16u16.to_le_bytes());
    w.extend_from_slice(b"data");
    w.extend_from_slice(&len.to_le_bytes());
    w.extend_from_slice(pcm);
    w
}

/// Speech to text (voice typing). `audio` is 16 kHz mono WAV (the app converts it: Gemini does not support webm,
/// and guessed at words it could not decode). The small model answers first: it is the fastest.
pub fn transcribe(audio: &[u8], mime: &str) -> Result<String, GErr> {
    let models = ["gemini-flash-lite-latest", "gemini-flash-latest", "gemini-2.5-flash"].iter().map(|s| s.to_string()).collect();
    let never = Arc::new(AtomicBool::new(false));
    let g = Gen {
        system: "You are a dictation engine. Write down exactly the words spoken in the audio, in the language they are spoken in, \
                 with normal punctuation. Never answer, explain, translate, complete or add anything: if the speaker asks a question, \
                 write the question down. Numbers and technical names (V8, 555, MOSFET) stay as they are normally written. \
                 If there is no clear speech, return exactly [silence].",
        contents: vec![json!({ "role": "user", "parts": [inline_part(mime, audio), text_part("Transcribe the audio.")] })],
        json: false,
        temperature: 0.0,
        patience: 15,
        think: 0,
    };
    let t = generate_with(models, &g, &never, |_| {})?.text;
    let t = t.trim().trim_matches('"').trim();
    Ok(if t.to_lowercase().contains("[silence]") { String::new() } else { t.to_string() })
}

#[cfg(test)]
pub fn hear(wav: &[u8]) -> Result<String, GErr> {
    let models = ["gemini-flash-latest", "gemini-2.5-flash", "gemini-flash-lite-latest"].iter().map(|s| s.to_string()).collect();
    let g = Gen {
        system: "You judge sound recordings by ear. Be brief and honest.",
        contents: vec![json!({ "role": "user", "parts": [inline_part("audio/wav", wav), text_part("In two sentences: what machine is this, does it sound like a real recording or synthetic, does the speed change during it, and are there clicks, gaps or an obvious repeat?")] })],
        json: false, temperature: 0.0, patience: 40, think: 0,
    };
    Ok(generate_with(models, &g, &Arc::new(AtomicBool::new(false)), |_| {})?.text)
}

/// Checks the key with one tiny request.
pub fn status() -> Value {
    if key().is_none() {
        return json!({ "ok": false, "hasKey": false, "message": "Add your free Gemini API key to start building." });
    }
    match once("", vec![text_part("Reply with exactly: ok")], false) {
        Ok(_) => json!({ "ok": true, "hasKey": true, "message": "Gemini is ready." }),
        Err(e) => json!({ "ok": false, "hasKey": true, "message": e.to_string() }),
    }
}

/// GET with patience: Wikimedia answers 429 when asked too fast, so wait and try again (up to 3 times).
fn get_patient(url: &str) -> Result<ureq::Response, String> {
    let mut last = String::new();
    for attempt in 0..3u64 {
        match agent().get(url).call() {
            Ok(r) => return Ok(r),
            Err(ureq::Error::Status(code @ (429 | 503), r)) => {
                let wait = r.header("retry-after").and_then(|v| v.trim().parse::<u64>().ok()).unwrap_or(4 * (attempt + 1)).clamp(2, 20);
                last = format!("busy ({code})");
                std::thread::sleep(Duration::from_secs(wait));
            }
            Err(ureq::Error::Status(code, _)) => return Err(format!("error {code}")),
            Err(e) => {
                last = e.to_string();
                std::thread::sleep(Duration::from_secs(1));
            }
        }
    }
    Err(last)
}

pub fn fetch_json(url: &str) -> Result<Value, String> {
    get_patient(url)?.into_json().map_err(|e| e.to_string())
}

/// Downloads an image. Anything bigger than 12 MB is refused (half an image is worse than none).
pub fn fetch_bytes(url: &str) -> Result<Vec<u8>, String> {
    const MAX: u64 = 12 * 1024 * 1024;
    let mut buf = vec![];
    get_patient(url)?.into_reader().take(MAX + 1).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    if buf.len() as u64 > MAX { return Err("too big".into()); }
    Ok(buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_stop_is_a_complete_reply() {
        assert_eq!(cut_reason("STOP"), None);
        assert_eq!(cut_reason("RECITATION").as_deref(), Some("RECITATION"));
        assert_eq!(cut_reason("MAX_TOKENS").as_deref(), Some("MAX_TOKENS"));
        assert!(cut_reason("").is_some());
    }
}
