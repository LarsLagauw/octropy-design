//! Fonts: what is in a font file, which ones this computer has, and fetching one when the person asks for it.
use crate::canvas::{Canvas, Res};
use fontdb::Database;
use serde_json::{Value, json};
use std::{collections::BTreeMap, process::Command, sync::OnceLock};
use ttf_parser::{Face, Tag, name_id};

/// The name, weights and style of a font file. `None` for the packed kinds (WOFF), which say nothing without unpacking.
fn about(bytes: &[u8]) -> Option<(String, String, bool)> {
    let face = Face::parse(bytes, 0).ok()?;
    let named = |id| face.names().into_iter().filter(|n| n.name_id == id).find_map(|n| n.to_string());
    let name = named(name_id::TYPOGRAPHIC_FAMILY).or_else(|| named(name_id::FAMILY))?;
    let range = face.variation_axes().into_iter().find(|a| a.tag == Tag::from_bytes(b"wght"));
    let weight = range.map_or(face.weight().to_number().to_string(), |a| format!("{} {}", a.min_value, a.max_value));
    Some((name, weight, face.is_italic()))
}

/// A font that somebody dropped: keeps it, and says how to use it.
pub fn take(canvas: &mut Canvas, file: &str, bytes: &[u8]) -> Res<Value> {
    if bytes.len() > 10 << 20 {
        return Err("A font may be 10 MB at most.".into());
    }
    let kind = match bytes.get(..4) {
        Some(b"wOF2") => "font/woff2",
        Some(b"wOFF") => "font/woff",
        Some(b"OTTO") => "font/otf",
        Some([0, 1, 0, 0]) | Some(b"true") => "font/ttf",
        _ => return Err("This is not a font that a browser knows (TTF, OTF, WOFF or WOFF2).".into()),
    };
    let stem = file.rsplit_once('.').map_or(file, |f| f.0);
    // A packed font says nothing; its file name mostly does: "Lora-BoldItalic".
    let guess = || {
        let small = stem.to_lowercase();
        let weights = [("thin", "100"), ("extralight", "200"), ("light", "300"), ("medium", "500"), ("semibold", "600"), ("extrabold", "800"), ("bold", "700"), ("black", "900")];
        let weight = weights.iter().find(|(w, _)| small.contains(w)).map_or(if small.contains("variable") || small.contains("[wght") { "100 900" } else { "400" }, |w| w.1);
        (stem.split(['-', '[', '_']).next().unwrap_or(stem).to_string(), weight.to_string(), small.contains("italic"))
    };
    let (name, weight, italic) = about(bytes).unwrap_or_else(guess);
    Ok(json!({ "name": name, "weight": weight, "style": if italic { "italic" } else { "normal" }, "asset": canvas.log.keep(kind, bytes)? }))
}

fn installed() -> &'static Database {
    static ALL: OnceLock<Database> = OnceLock::new();
    ALL.get_or_init(|| {
        let mut db = Database::new();
        db.load_system_fonts();
        db
    })
}
/// The names of the fonts on this computer.
pub fn families() -> Value {
    let mut all: Vec<&str> = installed().faces().filter_map(|f| f.families.first()).map(|f| &*f.0).filter(|n| !n.starts_with('.')).collect();
    all.sort_by_key(|n| n.to_lowercase());
    all.dedup();
    json!(all)
}
/// Copies a font of this computer into the canvas, so that it is there for everybody who opens it.
pub fn from_computer(canvas: &mut Canvas, family: &str) -> Res<Value> {
    let db = installed();
    let mut out = BTreeMap::new();
    for f in db.faces().filter(|f| f.families.iter().any(|n| n.0 == family)) {
        let Some(bytes) = db.with_face_data(f.id, |data, i| alone(data, i)).flatten() else { continue };
        if let Ok(mut one) = take(canvas, family, &bytes) {
            one["name"] = family.into();
            out.entry((one["weight"].to_string(), one["style"].to_string())).or_insert(one);
        }
    }
    if out.is_empty() { Err("That font could not be read.".into()) } else { Ok(out.into_values().collect::<Vec<_>>().into()) }
}
/// Some files hold several fonts. A browser wants one: its tables, in a file of their own.
fn alone(data: &[u8], index: u32) -> Option<Vec<u8>> {
    if !data.starts_with(b"ttcf") {
        return Some(data.into());
    }
    let long = |at: usize| Some(u32::from_be_bytes(data.get(at..at + 4)?.try_into().ok()?) as usize);
    let start = long(12 + 4 * index as usize)?;
    let count = u16::from_be_bytes(data.get(start + 4..start + 6)?.try_into().ok()?) as usize;
    let mut out = data.get(start..start + 12 + 16 * count)?.to_vec();
    for i in 0..count {
        let row = start + 12 + 16 * i;
        let table = data.get(long(row + 8)?..long(row + 8)? + long(row + 12)?)?;
        let at = (out.len() as u32).to_be_bytes();
        out[12 + 16 * i + 8..12 + 16 * i + 12].copy_from_slice(&at);
        out.extend(table);
        out.resize(out.len().next_multiple_of(4), 0);
    }
    Some(out)
}

/// Fetches something from the internet, and only because the person or their agent asked for exactly this. Every system has `curl`.
pub fn fetch(url: &str) -> Res<Vec<u8>> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Only addresses that begin with https:// or http://.".into());
    }
    let mut curl = Command::new("curl");
    // A browser's name: otherwise Google sends its largest kind of font.
    curl.args(["-sSfL", "--proto", "=http,https", "--proto-redir", "=http,https", "--max-time", "30", "--max-filesize", "52428800", "-A", "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15", "--", url]);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut curl, 0x0800_0000); // Without a black window.
    let out = curl.output().map_err(|e| format!("Fetching needs the program curl: {e}"))?;
    if out.status.success() { Ok(out.stdout) } else { Err(format!("That could not be fetched. {}", String::from_utf8_lossy(&out.stderr).trim()).into()) }
}
/// A family of Google's: fetched once, then it stays with the canvas. Only the pieces for the languages of Europe with Latin letters.
pub fn google(family: &str, axes: &str) -> Res<Vec<(Value, Vec<u8>)>> {
    if !family.chars().chain(axes.chars()).all(|c| c.is_ascii_alphanumeric() || " @,.;:".contains(c)) {
        return Err("That is no name of a font.".into());
    }
    let css = String::from_utf8(fetch(&format!("https://fonts.googleapis.com/css2?family={}:{axes}&display=swap", family.replace(' ', "+")))?)?;
    let mut out = vec![];
    for block in css.split("/* ").skip(1) {
        let (part, rules) = block.split_once(" */").unwrap_or_default();
        let get = |k: &str| rules.split_once(&format!("{k}:")).and_then(|r| r.1.split_once(';')).map(|r| r.0.trim().to_string()).unwrap_or_default();
        let url = rules.split_once("url(").and_then(|r| r.1.split_once(')')).map(|r| r.0).unwrap_or_default();
        if matches!(part, "latin" | "latin-ext") && url.starts_with("https://fonts.gstatic.com/") {
            out.push((json!({ "name": family, "weight": get("font-weight"), "style": get("font-style"), "range": get("unicode-range") }), fetch(url)?));
        }
    }
    if out.is_empty() { Err("Google does not know that font.".into()) } else { Ok(out) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fonts_of_this_computer() {
        let path = std::env::temp_dir().join(format!("design-fonts-{}.design", std::process::id()));
        let mut c = Canvas::open(&path).unwrap();
        let all = families();
        let Some(name) = all.as_array().unwrap().iter().filter_map(|n| n.as_str()).find(|n| ["Helvetica Neue", "Avenir Next", "DejaVu Sans", "Segoe UI", "Noto Sans"].contains(n)) else { return };
        let got = from_computer(&mut c, name).unwrap();
        for f in got.as_array().unwrap() {
            let (_, bytes) = c.log.asset(f["asset"].as_str().unwrap()).unwrap();
            assert!(about(&bytes).is_some(), "{f}");
        }
        assert!(take(&mut c, "x.ttf", b"nothing").is_err() && fetch("file:///etc/passwd").is_err() && google("x&y", "").is_err());
        std::fs::remove_file(path).unwrap();
    }
}
