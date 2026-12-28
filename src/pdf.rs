//! PDF: several into one, and out of one its pages: the drawing as SVG, the text as text, and its fonts as fonts that a browser knows.
use crate::canvas::{Res, to_base64};
use hayro_svg::{
    RenderCache, SvgRenderSettings, convert,
    hayro_interpret::{
        BlendMode, ClipPath, Context, Device, DrawMode, DrawProps, Image, ImageDrawProps, InterpreterCache, InterpreterSettings, Paint, SoftMask,
        font::{Glyph, GlyphRun},
        hayro_cmap::BfString,
        interpret_page,
        util::TransformExt,
    },
    hayro_syntax::Pdf,
};
use kurbo::{BezPath, PathEl, Point, Rect};
use lopdf::{Document, Object, dictionary};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap},
    fmt::Write,
};

/// A dot of the screen is 1/96 inch, one of a PDF 1/72.
const PX: f64 = 96.0 / 72.0;
/// Where a line of text begins above the line it stands on; our own fonts have it so.
const ASCENT: f64 = 0.8;

struct Face {
    name: String,
    bold: bool,
    italic: bool,
    glyphs: BTreeMap<char, (f64, BezPath, u128)>,
}
/// Letters that follow each other in one look.
struct Run {
    face: usize,
    size: f64,
    colour: [u8; 4],
    angle: f64,
    from: Point,
    /// Where the next letter is expected, and how long the text is by itself.
    next: Point,
    long: f64,
    /// Between the letters of a word: how much more than by itself, and how often that was seen.
    more: (f64, f64),
    text: String,
}
#[derive(Default)]
struct Words {
    faces: Vec<Face>,
    known: HashMap<(u128, usize), usize>,
    runs: Vec<Run>,
}

impl<'a> Device<'a> for Words {
    fn draw_path(&mut self, _: &BezPath, _: DrawProps<'a>, _: &DrawMode) {}
    fn push_clip_path(&mut self, _: &ClipPath) {}
    fn push_transparency_group(&mut self, _: f32, _: Option<SoftMask<'a>>, _: BlendMode, _: bool, _: bool) {}
    fn draw_image(&mut self, _: Image<'a, '_>, _: ImageDrawProps<'a>) {}
    fn pop_clip(&mut self) {}
    fn pop_transparency_group(&mut self) {}
    fn draw_glyph_run(&mut self, run: &GlyphRun<'_, 'a>, props: DrawProps<'a>, mode: &DrawMode) {
        if matches!(mode, DrawMode::Invisible) {
            return;
        }
        let colour = match &props.paint {
            Paint::Color(c) => c.to_rgba().to_rgba8(),
            _ => [0, 0, 0, 255],
        };
        for one in run.glyphs() {
            let Glyph::Outline(glyph) = &**one else { continue };
            let t = props.transform * one.transform();
            let (at, right, up) = (t * Point::ZERO, t * Point::new(1000.0, 0.0) , t * Point::new(0.0, 1000.0));
            let size = (up - at).hypot();
            if size < 0.1 || !size.is_finite() {
                continue;
            }
            let along = (right - at) / 1000.0;
            let what = match glyph.as_unicode() { Some(BfString::Char(c)) => c.to_string(), Some(BfString::String(s)) => s, None => String::new() };
            let mut letters = what.chars();
            let letter = match (&*what, letters.next(), letters.next()) {
                ("fi", ..) => '\u{FB01}', ("fl", ..) => '\u{FB02}', ("ff", ..) => '\u{FB00}', ("ffi", ..) => '\u{FB03}', ("ffl", ..) => '\u{FB04}',
                (_, Some(c), None) if !c.is_control() => c,
                // Nobody knows what it says; it still has to look right.
                _ => char::from_u32(0xE000 + glyph.char_code() % 6000).unwrap(),
            };
            let (face, wide) = self.letter(glyph, letter);
            let angle = along.y.atan2(along.x).to_degrees();
            let next = at + along * wide;
            let last = self.runs.last_mut().filter(|r| r.face == face && r.colour == colour && (r.size - size).abs() < 0.05 && (r.angle - angle).abs() < 0.5);
            if let Some(r) = last {
                // How far from where it was expected: along the line, and off it.
                let (gap, unit) = (at - r.next, along / along.hypot().max(1e-9));
                let (ahead, off) = (gap.dot(unit), gap.cross(unit).abs());
                if off < size * 0.05 && ahead > -size * 0.3 && ahead < size * 1.5 {
                    if ahead > size * 0.18 && !r.text.ends_with(' ') && letter != ' ' {
                        r.text.push(' ');
                        r.long += size * 0.25;
                    }
                    if letter != ' ' && !r.text.ends_with(' ') {
                        r.more = (r.more.0 + ahead, r.more.1 + 1.0);
                    }
                    r.text.push(letter);
                    r.long += along.hypot() * wide;
                    r.next = next;
                    continue;
                }
            }
            self.runs.push(Run { face, size, colour, angle, from: at, next, long: along.hypot() * wide, more: (0.0, 0.0), text: letter.into() });
        }
    }
}
impl Words {
    /// The face a letter belongs to, and how wide it is. One letter that has two shapes in a font makes a second face.
    fn letter(&mut self, glyph: &hayro_svg::hayro_interpret::font::OutlineGlyph, letter: char) -> (usize, f64) {
        let (id, key) = (glyph.identifier(), glyph.identifier().font_key());
        let shape = id.glyph_key();
        let mut n = 0;
        loop {
            let face = *self.known.entry((key, n)).or_insert_with(|| {
                let about = glyph.font_data();
                let name = about.as_ref().and_then(|d| d.postscript_name.as_ref()).map(|n| n.to_string()).unwrap_or("Text".into());
                let small = name.to_lowercase();
                self.faces.push(Face { bold: small.contains("bold") || small.contains("black") || small.contains("heavy"), italic: small.contains("italic") || small.contains("oblique"), name, glyphs: BTreeMap::new() });
                self.faces.len() - 1
            });
            let glyphs = &mut self.faces[face].glyphs;
            match glyphs.get(&letter) {
                Some((wide, _, s)) if *s == shape => return (face, *wide),
                None => {
                    let outline = glyph.outline();
                    let wide = glyph.advance_width().map(f64::from).unwrap_or_else(|| kurbo::Shape::bounding_box(&outline).x1);
                    glyphs.insert(letter, (wide, outline, shape));
                    return (face, wide);
                }
                _ => n += 1,
            }
        }
    }
}

/// The first `most` pages: `{ w, h, svg, html, css }` each, and how many more there are.
pub fn read(bytes: &[u8], most: usize) -> Res<Value> {
    let pdf = Pdf::new(bytes.to_vec()).map_err(|_| "This PDF cannot be read. It may be damaged, or need a password.")?;
    let (settings, cache, words) = (InterpreterSettings::default(), InterpreterCache::new(), RenderCache::new());
    let mut out = vec![];
    for page in pdf.pages().iter().take(most) {
        let (w, h) = page.render_dimensions();
        let (w, h) = (w as f64, h as f64);
        let mut take = Words::default();
        let mut state = Context::new(page.initial_transform(true).to_kurbo(), Rect::new(0.0, 0.0, w, h), &cache, page.xref(), settings.clone());
        interpret_page(page, &mut state, &mut take);
        let svg = convert(page, &words, &settings, &SvgRenderSettings::default());
        let (mut css, mut html) = (String::new(), String::new());
        for (i, f) in take.faces.iter().enumerate() {
            let _ = write!(css, "@font-face{{font-family:\"{}\";src:url(data:font/ttf;base64,{})}}", face_name(f, i), to_base64(&font(f)));
        }
        for r in &take.runs {
            let text = r.text.trim_end();
            if text.trim().is_empty() {
                continue;
            }
            let real = (r.next - r.from).hypot();
            let gaps = text.chars().filter(|c| *c == ' ').count();
            // Between letters as it was there; what is then too long or too short goes between the words.
            let each = if r.more.1 > 0.0 { r.more.0 / r.more.1 } else { 0.0 };
            let left = if gaps > 0 { (real - r.long - each * (r.text.chars().count() as f64 - 1.0)) / gaps as f64 } else { 0.0 };
            let set = |name: &str, v: f64| if v.abs() < 0.01 { String::new() } else { format!("{name}:{:.3}px;", v * PX) };
            let space = set("letter-spacing", each) + &set("word-spacing", left);
            let [red, green, blue, alpha] = r.colour;
            let colour = if alpha == 255 { format!("#{red:02x}{green:02x}{blue:02x}") } else { format!("rgba({red}, {green}, {blue}, {:.2})", alpha as f64 / 255.0) };
            let turn = if r.angle.abs() > 0.05 { format!("rotate:{:.2}deg;transform-origin:0 {}%;", r.angle, ASCENT * 100.0) } else { String::new() };
            let _ = write!(html, "<div data-o-draw=\"text\" style=\"position:absolute;left:{:.2}px;top:{:.2}px;width:max-content;white-space:pre;font-family:'{}', {};font-size:{:.2}px;line-height:1;color:{colour};{space}{turn}\">{}</div>",
                r.from.x * PX, (r.from.y - r.size * ASCENT) * PX, face_name(&take.faces[r.face], r.face), like(&take.faces[r.face]), r.size * PX, text.replace('&', "&amp;").replace('<', "&lt;"));
        }
        out.push(json!({ "w": (w * PX).round(), "h": (h * PX).round(), "svg": without_letters(&svg), "css": css, "html": html }));
    }
    if out.is_empty() {
        return Err("There are no pages in it.".into());
    }
    Ok(json!({ "more": pdf.pages().len().saturating_sub(out.len()), "pages": out }))
}
fn face_name(f: &Face, i: usize) -> String {
    format!("{} {i}", f.name.chars().map(|c| if c.is_alphanumeric() || c == '-' { c } else { ' ' }).collect::<String>())
}
/// What to fall back on for letters that somebody adds.
fn like(f: &Face) -> &'static str {
    let n = f.name.to_lowercase();
    if n.contains("mono") || n.contains("courier") { "monospace" } else if ["times", "serif", "georgia", "garamond", "roman", "cmr", "minion"].iter().any(|s| n.contains(s)) && !n.contains("sans") { "serif" } else { "sans-serif" }
}
/// The drawing without the letters in it: those are text now.
fn without_letters(svg: &str) -> String {
    let (mut out, mut rest) = (String::with_capacity(svg.len()), svg);
    while let Some(i) = rest.find("<use xlink:href=\"#g") {
        out += &rest[..i];
        rest = rest[i..].find("/>").map_or("", |e| &rest[i + e + 2..]);
    }
    out + rest
}

/// A TrueType font of these letters. Whatever kind of font the PDF had, this kind every browser takes.
fn font(face: &Face) -> Vec<u8> {
    let (mut glyf, mut loca, mut hmtx) = (vec![], vec![0u32, 0], vec![500u16.to_be_bytes(), [0, 0]].concat());
    let (mut most, mut most_rows, mut all) = (0, 0, [i16::MAX, i16::MAX, i16::MIN, i16::MIN]);
    for (wide, path, _) in face.glyphs.values() {
        let rows = curves(path);
        let points: Vec<_> = rows.iter().flatten().collect();
        let least = |f: fn(&(i16, i16, bool)) -> i16| points.iter().map(|p| f(p)).min().unwrap_or(0);
        let largest = |f: fn(&(i16, i16, bool)) -> i16| points.iter().map(|p| f(p)).max().unwrap_or(0);
        let b = [least(|p| p.0), least(|p| p.1), largest(|p| p.0), largest(|p| p.1)];
        if !points.is_empty() {
            all = [all[0].min(b[0]), all[1].min(b[1]), all[2].max(b[2]), all[3].max(b[3])];
            (most, most_rows) = (most.max(points.len()), most_rows.max(rows.len()));
            glyf.extend((rows.len() as i16).to_be_bytes());
            b.iter().for_each(|v| glyf.extend(v.to_be_bytes()));
            let mut end = 0;
            for r in &rows {
                end += r.len();
                glyf.extend((end as u16 - 1).to_be_bytes());
            }
            glyf.extend([0, 0]);
            glyf.extend(points.iter().map(|p| p.2 as u8));
            let mut last = (0, 0);
            for p in &points { glyf.extend(p.0.wrapping_sub(last.0).to_be_bytes()); last.0 = p.0 }
            for p in &points { glyf.extend(p.1.wrapping_sub(last.1).to_be_bytes()); last.1 = p.1 }
            while !glyf.len().is_multiple_of(4) { glyf.push(0) }
        }
        loca.push(glyf.len() as u32);
        hmtx.extend((wide.round().clamp(0.0, 30000.0) as u16).to_be_bytes());
        hmtx.extend(b[0].to_be_bytes());
    }
    let words = |v: &[i32]| -> Vec<u8> { v.iter().flat_map(|n| (*n as u16).to_be_bytes()).collect() };
    let long = |n: u32| n.to_be_bytes();
    if all[0] == i16::MAX { all = [0; 4] }
    let count = face.glyphs.len() as i32 + 1;
    let widest = face.glyphs.values().map(|g| g.0 as i32).max().unwrap_or(500).max(500);
    // Which letter is which glyph: one piece per letter, and an end.
    let letters: Vec<(u32, i32)> = face.glyphs.keys().enumerate().map(|(i, c)| (*c as u32, i as i32 + 1)).collect();
    let near: Vec<(i32, i32)> = letters.iter().filter(|(c, _)| *c < 0xFFFF).map(|(c, g)| (*c as i32, *g)).collect();
    let (n, log) = (near.len() as i32 + 1, (near.len() as u32 + 1).ilog2() as i32);
    let mut four = words(&[4, 16 + 8 * n, 0, n * 2, 2 << log, log, n * 2 - (2 << log)]);
    four.extend(near.iter().map(|(c, _)| *c).chain([0xFFFF]).flat_map(|c| (c as u16).to_be_bytes()));
    four.extend([0, 0]);
    four.extend(near.iter().map(|(c, _)| *c).chain([0xFFFF]).flat_map(|c| (c as u16).to_be_bytes()));
    four.extend(near.iter().map(|(c, g)| g - c).chain([1]).flat_map(|d| (d as u16).to_be_bytes()));
    four.extend(vec![0; n as usize * 2]);
    let mut twelve = [words(&[12, 0]), long(16 + 12 * letters.len() as u32).to_vec(), long(0).to_vec(), long(letters.len() as u32).to_vec()].concat();
    letters.iter().for_each(|(c, g)| twelve.extend([long(*c), long(*c), long(*g as u32)].concat()));
    let cmap = [words(&[0, 2, 3, 1]), long(20).to_vec(), words(&[3, 10]), long(20 + four.len() as u32).to_vec(), four, twelve].concat();
    let name: Vec<u8> = face.name.encode_utf16().take(60).flat_map(u16::to_be_bytes).collect();
    let names = [1, 2, 4, 6];
    let mut naming = words(&[0, names.len() as i32, 6 + 12 * names.len() as i32]);
    names.iter().for_each(|id| naming.extend(words(&[3, 1, 0x409, *id, name.len() as i32, 0])));
    naming.extend(&name);
    let b = all.map(i32::from);
    let (first, last) = (near.first().map_or(0, |l| l.0), near.last().map_or(0, |l| l.0));
    let (up, down) = ((ASCENT * 1000.0) as i32, ((1.0 - ASCENT) * 1000.0) as i32);
    let head = [words(&[1, 0, 1, 0, 0, 0, 0x5F0F, 0x3CF5, 3, 1000]), vec![0; 16], words(&b), words(&[face.bold as i32 + 2 * face.italic as i32, 8, 2, 1, 0])].concat();
    let hhea = words(&[1, 0, up, -down, 0, widest, b[0], 0, b[2], 1, 0, 0, 0, 0, 0, 0, 0, count]);
    let maxp = words(&[1, 0, count, most as i32, most_rows as i32, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
    let mut os2 = words(&[4, 500, 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 250, 0]);
    os2.extend([0; 10]);
    os2.extend([0; 16]);
    os2.extend(b"NONE");
    os2.extend(words(&[0x40, first, last, up, -down, 0, up.max(b[3]), down.max(-b[1])]));
    os2.extend([0; 8]);
    os2.extend(words(&[500, 700, 0, 32, 1]));
    let post = [words(&[3, 0, 0, 0, -100, 50]), vec![0; 20]].concat();
    let loca: Vec<u8> = loca.iter().flat_map(|v| v.to_be_bytes()).collect();
    if glyf.is_empty() { glyf.extend([0; 4]) }
    let tables: [(&[u8; 4], Vec<u8>); 10] = [(b"OS/2", os2), (b"cmap", cmap), (b"glyf", glyf), (b"head", head), (b"hhea", hhea), (b"hmtx", hmtx), (b"loca", loca), (b"maxp", maxp), (b"name", naming), (b"post", post)];
    let mut out = [vec![0, 1, 0, 0], words(&[10, 128, 3, 32])].concat();
    let mut at = 12 + 16 * tables.len() as u32;
    for (tag, t) in &tables {
        let whole = |c: &[u8]| c.iter().chain(&[0; 3]).take(4).fold(0u32, |n, b| n << 8 | *b as u32);
        let sum = t.chunks(4).fold(0u32, |s, c| s.wrapping_add(if c.len() == 4 { whole(c) } else { whole(&[c, &[0; 4][c.len()..]].concat()) }));
        out.extend([&tag[..], &long(sum), &long(at), &long(t.len() as u32)].concat());
        at += (t.len() as u32).next_multiple_of(4);
    }
    for (_, t) in &tables {
        out.extend(t);
        while !out.len().is_multiple_of(4) { out.push(0) }
    }
    out
}
/// The rows of points of a letter: x, y, and whether the line goes through it. TrueType bends with one handle, others with two.
fn curves(path: &BezPath) -> Vec<Vec<(i16, i16, bool)>> {
    let point = |p: Point, on| (p.x.round().clamp(-16000.0, 16000.0) as i16, p.y.round().clamp(-16000.0, 16000.0) as i16, on);
    let (mut rows, mut at) = (Vec::<Vec<_>>::new(), Point::ZERO);
    for e in path.elements() {
        let row = rows.last_mut();
        match (*e, row) {
            (PathEl::MoveTo(p), _) => { rows.push(vec![point(p, true)]); at = p }
            (PathEl::LineTo(p), Some(r)) => { r.push(point(p, true)); at = p }
            (PathEl::QuadTo(a, p), Some(r)) => { r.extend([point(a, false), point(p, true)]); at = p }
            (PathEl::CurveTo(a, b, p), Some(r)) => {
                for (_, _, q) in kurbo::CubicBez::new(at, a, b, p).to_quads(0.5) { r.extend([point(q.p1, false), point(q.p2, true)]) }
                at = p;
            }
            _ => {}
        }
    }
    for r in &mut rows {
        if r.len() > 1 && r.first() == r.last() { r.pop(); }
    }
    rows.retain(|r| r.len() > 2);
    rows
}

/// The Mac makes a dot of the screen as large as a dot of the PDF. On paper it has to be 1/96 inch.
#[cfg(target_os = "macos")]
pub fn to_paper(bytes: &[u8]) -> Res<Vec<u8>> {
    let mut d = Document::load_mem(bytes)?;
    let (before, after) = (d.add_object(lopdf::Stream::new(dictionary! {}, b"q 0.75 0 0 0.75 0 0 cm\n".to_vec())), d.add_object(lopdf::Stream::new(dictionary! {}, b"\nQ".to_vec())));
    for id in d.get_pages().into_values() {
        let page = d.get_dictionary_mut(id)?;
        for key in [&b"MediaBox"[..], b"CropBox", b"TrimBox", b"BleedBox", b"ArtBox"] {
            if let Ok(Object::Array(b)) = page.get_mut(key) {
                b.iter_mut().for_each(|v| if let Ok(n) = v.as_float() { *v = (n * 0.75).into() });
            }
        }
        let was = page.get(b"Contents")?.clone();
        let mut all = vec![before.into()];
        match was { Object::Array(many) => all.extend(many), one => all.push(one) }
        all.push(after.into());
        page.set("Contents", all);
    }
    let mut out = vec![];
    d.save_to(&mut out)?;
    Ok(out)
}
/// The first page of each, one after the other.
pub fn join(all: &[Vec<u8>]) -> Res<Vec<u8>> {
    let mut out = Document::with_version("1.7");
    let home = out.new_object_id();
    let mut kids: Vec<Object> = vec![];
    for bytes in all {
        let mut one = Document::load_mem(bytes)?;
        one.renumber_objects_with(out.max_id + 1);
        out.max_id = one.max_id;
        // A page of paper is as large as its frame; what a system puts on a second one is empty.
        for id in one.get_pages().into_values().take(1) {
            // What a page has from the parts above it goes into the page itself.
            let mut page = one.get_dictionary(id)?.clone();
            for key in [&b"Resources"[..], b"MediaBox", b"CropBox", b"Rotate"] {
                let mut up = page.get(b"Parent").and_then(|p| p.as_reference()).ok();
                while let (false, Some(parent)) = (page.has(key), up.and_then(|u| one.get_dictionary(u).ok())) {
                    if let Ok(v) = parent.get(key) { page.set(key, v.clone()) }
                    up = parent.get(b"Parent").and_then(|p| p.as_reference()).ok();
                }
            }
            page.set("Parent", home);
            one.objects.insert(id, page.into());
            kids.push(id.into());
        }
        out.objects.append(&mut one.objects);
    }
    let count = kids.len() as i64;
    out.objects.insert(home, dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => count }.into());
    let top = out.add_object(dictionary! { "Type" => "Catalog", "Pages" => home });
    out.trailer.set("Root", top);
    out.prune_objects();
    let mut bytes = vec![];
    out.save_to(&mut bytes)?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A PDF with words and a drawing comes in as text and SVG, with a font for exactly its letters; and two of them join into one.
    #[test]
    fn in_and_out() {
        let page = "BT /F 24 Tf 72 700 Td (Hello fine world) Tj ET 1 0 0 rg 72 500 100 50 re f";
        let mut d = Document::with_version("1.4");
        let home = d.new_object_id();
        let content = d.add_object(lopdf::Stream::new(dictionary! {}, page.into()));
        let f = d.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Times-Roman" });
        let one = d.add_object(dictionary! { "Type" => "Page", "Parent" => home, "Contents" => content });
        d.objects.insert(home, dictionary! { "Type" => "Pages", "Kids" => vec![one.into()], "Count" => 1, "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()], "Resources" => dictionary! { "Font" => dictionary! { "F" => f } } }.into());
        let top = d.add_object(dictionary! { "Type" => "Catalog", "Pages" => home });
        d.trailer.set("Root", top);
        let mut bytes = vec![];
        d.save_to(&mut bytes).unwrap();
        let two = join(&[bytes.clone(), bytes.clone()]).unwrap();
        for (bytes, pages) in [(bytes, 1), (two, 2)] {
            let all = read(&bytes, 50).unwrap();
            assert_eq!(all["pages"].as_array().unwrap().len(), pages);
            let p = &all["pages"][pages - 1];
            assert_eq!((p["w"].as_f64(), p["h"].as_f64()), (Some(816.0), Some(1056.0)));
            let html = p["html"].as_str().unwrap();
            assert!(html.contains(">Hello fine world</div>") && html.contains("left:96.00px") && html.contains("font-size:32.00px"), "{html}");
            assert!(!p["svg"].as_str().unwrap().contains("#g") && p["svg"].as_str().unwrap().contains("<path"));
            let font = p["css"].as_str().unwrap().split("base64,").nth(1).unwrap().trim_end_matches(")}");
            let font = crate::canvas::base64(font).unwrap();
            let face = fontdb::Source::Binary(std::sync::Arc::new(font));
            let mut db = fontdb::Database::new();
            assert_eq!(db.load_font_source(face).len(), 1);
        }
        assert!(read(b"no pdf", 50).is_err());
        assert_eq!(read(&join(&vec![d_bytes(); 3]).unwrap(), 2).unwrap()["more"], 1);
        fn d_bytes() -> Vec<u8> {
            let mut d = Document::with_version("1.4");
            let home = d.new_object_id();
            let one = d.add_object(dictionary! { "Type" => "Page", "Parent" => home, "MediaBox" => vec![0.into(), 0.into(), 100.into(), 100.into()] });
            d.objects.insert(home, dictionary! { "Type" => "Pages", "Kids" => vec![one.into()], "Count" => 1 }.into());
            let top = d.add_object(dictionary! { "Type" => "Catalog", "Pages" => home });
            d.trailer.set("Root", top);
            let mut b = vec![];
            d.save_to(&mut b).unwrap();
            b
        }
    }
}
