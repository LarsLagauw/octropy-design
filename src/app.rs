//! What the page can ask of the program: `/` our own files, `/frame/…` a frame, `/asset/…` a picture or font, `/do/…` everything else.
use crate::{
    agents::Agent,
    canvas::{Canvas, Res},
    net::Net,
    studio::Job,
    together::Together,
};
use loro::TreeID;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    borrow::Cow,
    collections::{BTreeMap, HashMap},
    fs,
    hash::{BuildHasher, RandomState},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard, OnceLock,
        mpsc::{Sender, channel},
    },
    time::{Instant, UNIX_EPOCH},
};
use wry::http::{Request, Response};

/// What people read, and the name of our folders. "Octropy" alone is the program that connects friends.
pub const NAME: &str = "Octropy Design";
/// Our own pages. The system decides how such an address is written.
pub const HOME: &str = if cfg!(windows) { "http://design.localhost/" } else { "design://localhost/" };

/// The canvas page: our own files, and frames of ours in it. Nothing from anywhere else.
const PAGE: &str = "default-src 'none'; script-src HOME; style-src HOME 'unsafe-inline'; font-src HOME; connect-src HOME; frame-src HOME; img-src HOME data: blob:";
/// A frame: whatever is written inside it, and its own pictures and fonts. It reaches no page, no file and no network.
const FRAME: &str = "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; \
    img-src data: blob: HOMEasset/; font-src data: HOMEasset/; media-src data: blob: HOMEasset/";
/// The same for a canvas that may load from the internet. Still no way to send anything back by script, or to reach us.
const OPEN: &str = "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline' https:; script-src 'unsafe-inline' 'unsafe-eval' https:; \
    img-src data: blob: https: HOMEasset/; font-src data: https: HOMEasset/; media-src data: blob: https: HOMEasset/";

/// What the window has to do.
pub enum Do {
    Title(String),
    Ready,
    Quit,
    /// A picture of a frame, and how far that is.
    Shoot(Box<Job>),
    Loaded(u64),
    Drawn(u64),
    Shot(u64, Result<Vec<u8>, String>),
    /// The system's window to choose where to save, or what to open; the answer goes back to the page.
    Choose(Value, Box<dyn FnOnce(Vec<PathBuf>) + Send>),
    /// A window of its own for a prototype, at this address; and what that window asks: "close" or "full".
    Play(String),
    Player(&'static str),
    /// A colour from anywhere on the screen, as #rrggbb.
    Drop(Box<dyn Fn(Option<String>) + Send>),
    /// What the menu bar of the Mac has in it.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    Menus(Value),
    /// The look somebody chose ("light", "dark" or "system"), and whether that is dark now: for the bar of the window.
    Theme(String, bool),
    /// What the bar at the top of the page asks of its window: "drag", "zoom", "small", or the edge that is pulled ("n", "se", …).
    Window(String),
    /// The window comes to the front: somebody opened the app again.
    Front,
    /// A message for the page.
    Say(Value),
}
pub type Tell = Box<dyn Fn(Do) + Send + Sync>;
pub type Answer = Response<Cow<'static, [u8]>>;

pub struct App {
    canvases: Mutex<Vec<Option<Canvas>>>,
    /// Only our own page knows it, and has to say it when it asks for something. A frame cannot read it.
    pub key: String,
    start: Instant,
    pub tell: Tell,
    disk: Sender<fs::File>,
    /// The canvas to begin with; without one there is a list.
    first: Option<PathBuf>,
    /// Where the canvases stand when nobody says otherwise.
    pub home: PathBuf,
    /// Where the program keeps its own things.
    pub keep: PathBuf,
    pub together: Mutex<Together>,
    me: Mutex<String>,
    /// The canvas that is open in front.
    front: Mutex<Option<usize>>,
    /// Who is connected, and what they are writing in pieces.
    pub agents: Mutex<BTreeMap<u64, Agent>>,
    pub drafts: Mutex<HashMap<(usize, TreeID), String>>,
    /// Where files may be written: only what was chosen in the system's own window.
    chosen: Mutex<Vec<PathBuf>>,
    /// Only there once somebody wants to work together.
    pub net: OnceLock<Net>,
    /// For tests: the post without a network.
    #[allow(clippy::type_complexity)]
    pub mail: Option<Box<dyn Fn(&str, Vec<u8>, bool) + Send + Sync>>,
}

/// For tests: `DESIGN_TRY` names a script that runs once everything is drawn. The window then stays behind everything else.
pub fn trying() -> Option<std::ffi::OsString> {
    std::env::var_os("DESIGN_TRY")
}
pub fn say(line: &str) {
    if trying().is_some() {
        println!("{line}");
    }
}

fn answer(status: u16, kind: &str, policy: &str, body: impl Into<Cow<'static, [u8]>>) -> Answer {
    Response::builder().status(status).header("Content-Type", kind).header("Content-Security-Policy", policy.replace("HOME", HOME))
        .header("Cache-Control", "no-store").body(body.into()).unwrap()
}
fn none() -> Answer {
    answer(404, "text/plain", "", b"".as_slice())
}

/// Our own files, inside the program.
fn own(name: &str) -> Option<(&'static str, Cow<'static, [u8]>)> {
    macro_rules! files { ($($name:literal $kind:literal),* $(,)?) => { match name { $($name => Some(($kind, Cow::Borrowed(include_bytes!(concat!("../web/", $name)).as_slice()))),)* _ => None } } }
    // While building it, a change of a page needs no new program.
    #[cfg(debug_assertions)]
    if let Ok(now) = fs::read(Path::new("web").join(name)) {
        return Some(("", now.into())).map(|(_, b)| (if name.ends_with("css") { "text/css" } else if name.ends_with("js") { "text/javascript" } else { "font/woff2" }, b));
    }
    files! {
        "app.css" "text/css", "frame.js" "text/javascript", "fonts/inter.woff2" "font/woff2", "fonts/geist-mono.woff2" "font/woff2",
        "app.js" "text/javascript", "base.js" "text/javascript", "view.js" "text/javascript", "pick.js" "text/javascript", "hands.js" "text/javascript",
        "guides.js" "text/javascript", "path.js" "text/javascript", "edits.js" "text/javascript", "commands.js" "text/javascript", "layers.js" "text/javascript",
        "fields.js" "text/javascript", "design.js" "text/javascript", "sizes.js" "text/javascript", "icons.js" "text/javascript",
        "parts.js" "text/javascript", "tokens.js" "text/javascript", "play.js" "text/javascript", "together.js" "text/javascript", "files.js" "text/javascript", "export.js" "text/javascript", "import.js" "text/javascript", "fonts.js" "text/javascript", "find.js" "text/javascript", "crop.js" "text/javascript", "history.js" "text/javascript", "agents.js" "text/javascript", "player.js" "text/javascript", "run.js" "text/javascript", "comments.js" "text/javascript",
    }
}

/// A picture's name in the file, "asset:<hash>", as the address it is shown from. And the other way round.
pub fn shown(html: &str) -> String {
    swap(html, "asset:", "/asset/")
}
pub fn kept(html: &str) -> String {
    swap(&html.replace(&format!("{HOME}asset/"), "/asset/"), "/asset/", "asset:")
}
fn swap(text: &str, from: &str, to: &str) -> String {
    let (mut out, mut rest) = (String::with_capacity(text.len()), text);
    while let Some(i) = rest.find(from) {
        let (before, after) = (&rest[..i], &rest[i + from.len()..]);
        let hash = after.len() >= 64 && after.as_bytes()[..64].iter().all(|b| b.is_ascii_hexdigit());
        out += before;
        out += if hash { to } else { from };
        rest = after;
    }
    out + rest
}

/// "a%20b" as "a b".
fn plain(text: &str) -> String {
    let (mut out, b, mut i) = (vec![], text.as_bytes(), 0);
    while i < b.len() {
        let two = text.get(i + 1..i + 3).filter(|_| b[i] == b'%').and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(two.unwrap_or(b[i]));
        i += if two.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into()
}
/// A name in this folder that nothing has yet.
pub fn free(dir: &Path, name: &str) -> PathBuf {
    let clean: String = name.chars().map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '-' } else { c }).collect();
    let clean = clean.trim_start_matches('.');
    let (stem, end) = clean.rsplit_once('.').map_or((clean, String::new()), |(s, e)| (s, format!(".{e}")));
    let stem = if stem.trim().is_empty() { "Untitled" } else { stem.trim() };
    (1..).map(|n| dir.join(if n == 1 { format!("{stem}{end}") } else { format!("{stem} {n}{end}") })).find(|p| !p.exists()).unwrap()
}
pub fn serve_with(app: &Arc<App>, request: Request<Vec<u8>>, respond: wry::RequestAsyncResponder) {
    app.serve(request, move |a| respond.respond(a));
}

/// Where the canvases stand when nobody says otherwise, and where the program keeps its own things: those stay on this computer, also
/// when somebody has their documents copied to other ones.
pub fn folders() -> (PathBuf, PathBuf) {
    if let Some(d) = std::env::var_os("DESIGN_HOME") {
        let d = PathBuf::from(d);
        return (d.clone(), d.join(".own"));
    }
    let var = |k: &str| std::env::var_os(k).filter(|v| !v.is_empty()).map(PathBuf::from);
    let user = var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default();
    #[cfg(target_os = "linux")]
    let documents = std::process::Command::new("xdg-user-dir").arg("DOCUMENTS").output().ok().and_then(|o| Some(PathBuf::from(String::from_utf8(o.stdout).ok()?.trim()))).filter(|p| p.is_absolute() && *p != user);
    #[cfg(windows)]
    let documents = unsafe {
        use windows_sys::Win32::{System::Com::CoTaskMemFree, UI::Shell::{FOLDERID_Documents, SHGetKnownFolderPath}};
        let mut text = std::ptr::null_mut();
        let found = SHGetKnownFolderPath(&FOLDERID_Documents, 0, std::ptr::null_mut(), &mut text) == 0;
        let long = (0..).take_while(|i| found && *text.add(*i) != 0).count();
        let path = found.then(|| PathBuf::from(String::from_utf16_lossy(std::slice::from_raw_parts(text, long))));
        CoTaskMemFree(text.cast());
        path
    };
    #[cfg(target_os = "macos")]
    let documents = None;
    let own = if cfg!(target_os = "macos") { user.join("Library/Application Support") } else if cfg!(windows) { var("LOCALAPPDATA").unwrap_or(user.join("AppData").join("Local")) } else { var("XDG_DATA_HOME").unwrap_or(user.join(".local/share")) };
    (documents.unwrap_or(user.join("Documents")).join(NAME), own.join(NAME))
}

/// Who uses this computer, until they say another name.
pub fn user() -> String {
    std::env::var(if cfg!(windows) { "USERNAME" } else { "USER" }).unwrap_or("Me".into())
}
fn random() -> String {
    let one = || RandomState::new().hash_one(0);
    format!("{:016x}{:016x}", one(), one())
}

impl App {
    pub fn new(first: Option<PathBuf>, start: Instant, tell: Tell) -> App {
        // Making certain that something is on the disk takes a while, so that happens beside the work; several changes in one go.
        let (disk, wait) = channel::<fs::File>();
        std::thread::spawn(move || {
            while let Ok(mut file) = wait.recv() {
                while let Ok(next) = wait.try_recv() {
                    file = next;
                }
                let _ = file.sync_data();
            }
        });
        let (home, keep) = folders();
        let together = Mutex::new(Together::load(&keep.join("together.json")));
        App { canvases: Mutex::default(), key: random(), start, tell, disk, first, home, keep, together, chosen: Mutex::default(), me: Mutex::new(user()), front: Mutex::default(), agents: Mutex::default(), drafts: Mutex::default(), net: OnceLock::new(), mail: None }
    }
    pub fn random(&self) -> String {
        random()
    }
    fn all(&self) -> MutexGuard<'_, Vec<Option<Canvas>>> {
        // A step that went wrong halfway is no reason to stop: the file has only whole steps.
        self.canvases.lock().unwrap_or_else(|e| e.into_inner())
    }

    #[cfg(windows)]
    pub fn any_online(&self) -> bool {
        self.all().iter().flatten().any(|c| c.online())
    }
    /// What takes a while answers later; everything else at once.
    pub fn serve(self: &Arc<App>, request: Request<Vec<u8>>, reply: impl FnOnce(Answer) + Send + 'static) {
        let what = request.uri().path().trim_start_matches("/do/").to_string();
        if !matches!(&*what, "shoot" | "choose" | "eyedropper") || request.headers().get("x-key").is_none_or(|k| k.as_bytes() != self.key.as_bytes()) {
            return reply(self.at_once(request));
        }
        let ask: Value = serde_json::from_slice(request.body()).unwrap_or_default();
        if what == "eyedropper" {
            let reply = Mutex::new(Some(reply));
            return (self.tell)(Do::Drop(Box::new(move |c| if let Some(reply) = reply.lock().unwrap().take() { reply(answer(200, "application/json", "", json!(c).to_string().into_bytes())) })));
        }
        if what == "choose" {
            let app = self.clone();
            let save = ask["save"].is_string();
            return (self.tell)(Do::Choose(ask, Box::new(move |paths| {
                let mut chosen = app.chosen.lock().unwrap();
                let list: Vec<Value> = paths.into_iter().map(|p| {
                    let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
                    if save { chosen.push(p.clone()) }
                    json!({ "path": p, "name": name, "to": chosen.len().wrapping_sub(1) })
                }).collect();
                reply(answer(200, "application/json", "", Value::from(list).to_string().into_bytes()));
            })));
        }
        // `keep`: it is the picture of the canvas for the list.
        let keep = ask["keep"].as_str().map(|p| self.picture(Path::new(p)));
        self.shoot(&ask, Box::new(move |result| reply(match result {
            Ok(bytes) if keep.is_some() => {
                let to = keep.unwrap();
                let _ = fs::create_dir_all(to.parent().unwrap()).and_then(|_| fs::write(to, bytes));
                answer(200, "application/json", "", b"null".as_slice())
            }
            Ok(bytes) => answer(200, "application/octet-stream", "", bytes),
            Err(e) => answer(500, "text/plain; charset=utf-8", "", e.into_bytes()),
        })));
    }
    /// Pictures. `{ c, frame, scale, only: a layer, clip: [x, y, w, h] }` is one PNG; with `pdf: [frames]` they are the pages of one PDF.
    pub fn shoot(self: &Arc<App>, ask: &Value, done: crate::studio::Done) {
        let c = ask["c"].as_u64().unwrap_or(u64::MAX) as usize;
        let job = |frame: &str, pdf: bool, done| -> Res<Job> {
            let id = TreeID::try_from(frame).map_err(|_| "no such frame")?;
            let (w, h) = self.with(c, |canvas| {
                let n = |k| canvas.doc.number(id, k).filter(|n| *n >= 1.0);
                Ok((n("w").unwrap_or(100.0), n("h").unwrap_or(100.0)))
            })?;
            let n = |i: usize| ask["clip"][i].as_f64();
            let clip = match (n(0), n(1), n(2), n(3)) { (Some(x), Some(y), Some(w), Some(h)) => [x, y, w.max(1.0), h.max(1.0)], _ => [0.0, 0.0, w, h] };
            // Not more dots than a computer can hold.
            let scale = ask["scale"].as_f64().unwrap_or(1.0).clamp(0.05, 4.0).min((100e6 / (clip[2] * clip[3])).sqrt()).min(16000.0 / clip[2].max(clip[3]));
            let only = ask["only"].as_str().map(|o| format!("?only={o}")).unwrap_or_default();
            let look = (ask["look"] == true).then(|| ask["only"].as_str().unwrap_or_default().to_string());
            Ok(Job { what: format!("{c}/{frame}{only}"), size: (w, h), clip, scale, pdf, look, done })
        };
        let start = |frame: &str, pdf, done: crate::studio::Done| {
            let done = Arc::new(Mutex::new(Some(done)));
            let mine = done.clone();
            match job(frame, pdf, Box::new(move |r| if let Some(d) = mine.lock().unwrap().take() { d(r) })) {
                Ok(job) => (self.tell)(Do::Shoot(Box::new(job))),
                Err(e) => if let Some(d) = done.lock().unwrap().take() { d(Err(e.to_string())) },
            }
        };
        let Some(frames) = ask["pdf"].as_array() else { return start(ask["frame"].as_str().unwrap_or_default(), false, done) };
        let frames: Vec<String> = frames.iter().filter_map(|f| f.as_str()).take(40).map(String::from).collect();
        let all = Arc::new(Mutex::new((vec![None; frames.len()], Some(done))));
        for (i, frame) in frames.iter().enumerate() {
            let all = all.clone();
            start(frame, true, Box::new(move |r| {
                let mut all = all.lock().unwrap();
                all.0[i] = Some(r);
                if all.0.iter().all(|p| p.is_some()) && let Some(done) = all.1.take() {
                    let pages: Result<Vec<Vec<u8>>, String> = std::mem::take(&mut all.0).into_iter().flatten().collect();
                    done(pages.and_then(|p| crate::pdf::join(&p).map_err(|e| e.to_string())));
                }
            }));
        }
    }

    fn at_once(self: &Arc<App>, request: Request<Vec<u8>>) -> Answer {
        let path = request.uri().path().trim_start_matches('/').to_string();
        let (first, rest) = path.split_once('/').unwrap_or((&path, ""));
        match first {
            "" => answer(200, "text/html; charset=utf-8", PAGE, include_str!("../web/index.html").replace("KEY", &self.key).into_bytes()),
            "frame" => {
                let frame = rest.split_once('/').and_then(|(c, id)| Some((c.parse::<usize>().ok()?, TreeID::try_from(id).ok()?)));
                let canvases = self.all();
                let Some((canvas, id)) = frame.and_then(|(c, id)| Some((canvases.get(c)?.as_ref()?, id))) else { return none() };
                if canvas.frame_of(id) != Some(id) {
                    return none();
                }
                // Ours goes first in the head, before anything of the frame itself runs.
                let html = canvas.page(id, true, &format!("<script>{}</script>", String::from_utf8_lossy(&own("frame.js").unwrap().1)));
                answer(200, "text/html; charset=utf-8", if canvas.online() { OPEN } else { FRAME }, shown(&html).into_bytes())
            }
            // A prototype: our own page around it, and its frames with what makes them work.
            "play" => answer(200, "text/html; charset=utf-8", PAGE, include_str!("../web/player.html").replace("KEY", &self.key).into_bytes()),
            "run" => {
                let frame = rest.split_once('/').and_then(|(c, id)| Some((c.parse::<usize>().ok()?, TreeID::try_from(id).ok()?)));
                let canvases = self.all();
                let Some((canvas, id)) = frame.and_then(|(c, id)| Some((canvases.get(c)?.as_ref()?, id))) else { return none() };
                let html = canvas.page(id, true, &format!("<script>{}</script><style>[data-o-hidden]{{display:none!important}}</style>", String::from_utf8_lossy(&own("run.js").unwrap().1)));
                answer(200, "text/html; charset=utf-8", &(if canvas.online() { OPEN } else { FRAME }).replacen("allow-scripts", "allow-scripts allow-forms allow-modals", 1), shown(&html).into_bytes())
            }
            // A frame or component as it was: "<canvas>/<part>/<version>". No scripts.
            "version" => {
                let mut parts = rest.splitn(3, '/');
                let (c, id, v) = (parts.next().and_then(|c| c.parse::<usize>().ok()), parts.next().and_then(|i| TreeID::try_from(i).ok()), parts.next());
                let canvases = self.all();
                let Some((canvas, id, v)) = c.zip(id).zip(v).and_then(|((c, id), v)| Some((canvases.get(c)?.as_ref()?, id, v))) else { return none() };
                let Ok((html, _)) = canvas.back_then(id, v) else { return none() };
                let html = html.replacen("<head>", &format!("<head><style>{}[data-o-hidden]{{display:none!important}}</style>", canvas.dress()), 1);
                answer(200, "text/html; charset=utf-8", &FRAME.replace(" allow-scripts", ""), shown(&html).into_bytes())
            }
            // A frame by itself, for a picture of it. `only`: one layer of it, and nothing behind it.
            "picture" if rest.len() == 32 => match fs::read(self.keep.join("pictures").join(format!("{}.png", rest.replace(['/', '.', '\\'], "")))) {
                Ok(b) => answer(200, "image/png", "", b),
                Err(_) => none(),
            },
            "still" => {
                let frame = rest.split_once('/').and_then(|(c, id)| Some((c.parse::<usize>().ok()?, TreeID::try_from(id).ok()?)));
                let canvases = self.all();
                let Some((canvas, id)) = frame.and_then(|(c, id)| Some((canvases.get(c)?.as_ref()?, id))) else { return none() };
                let only = request.uri().query().and_then(|q| q.split('&').find_map(|p| p.strip_prefix("only="))).filter(|o| o.chars().all(|c| c.is_ascii_digit() || "@/".contains(c)));
                let alone = only.map(|o| format!("<style>html,body{{background:none!important}}body *{{visibility:hidden!important}}[data-o=\"{o}\"],[data-o=\"{o}\"] *{{visibility:visible!important}}</style>")).unwrap_or_default();
                let html = canvas.page(id, only.is_some(), "").replacen("</head>", &format!("<style>[data-o-hidden]{{display:none!important}}html{{overflow:hidden}}</style>{alone}</head>"), 1);
                answer(200, "text/html; charset=utf-8", if canvas.online() { OPEN } else { FRAME }, shown(&html).into_bytes())
            }
            // One element by itself, for its picture in a list. No scripts.
            "part" => {
                let part = rest.split_once('/').and_then(|(c, id)| Some((c.parse::<usize>().ok()?, TreeID::try_from(id).ok()?)));
                let canvases = self.all();
                let Some((canvas, id)) = part.and_then(|(c, id)| Some((canvases.get(c)?.as_ref()?, id))) else { return none() };
                let html = format!("<!DOCTYPE html><html><head><style>{}html,body{{margin:0;height:100%}}body{{display:grid;place-items:center;font-family:Inter,sans-serif;overflow:hidden}}body>*{{position:static!important;margin:0!important}}</style></head><body>{}</body></html>", canvas.dress(), canvas.doc.outer(id, false));
                answer(200, "text/html; charset=utf-8", &FRAME.replace(" allow-scripts", ""), shown(&html).into_bytes())
            }
            "asset" => {
                let found = self.all().iter_mut().flatten().find_map(|c| c.log.asset(rest));
                match found {
                    Some((kind, bytes)) => answer(200, &kind, "sandbox; default-src 'none'; style-src 'unsafe-inline'", bytes),
                    None => none(),
                }
            }
            "do" if request.headers().get("x-key").is_some_and(|k| k.as_bytes() == self.key.as_bytes()) => {
                match self.act(rest, request.body(), &plain(request.headers().get("x-name").and_then(|n| n.to_str().ok()).unwrap_or_default())) {
                    Ok(result) => answer(200, "application/json", "", shown(&result.to_string()).into_bytes()),
                    Err(e) => answer(500, "text/plain; charset=utf-8", "", e.to_string().into_bytes()),
                }
            }
            _ => match own(&path) {
                Some((kind, bytes)) => answer(200, kind, "", bytes),
                None => none(),
            },
        }
    }

    /// Does something with an open canvas, and sees that it gets on the disk.
    pub fn with<T>(&self, c: usize, f: impl FnOnce(&mut Canvas) -> Res<T>) -> Res<T> {
        let mut canvases = self.all();
        let canvas = canvases.get_mut(c).and_then(|c| c.as_mut()).ok_or("that canvas is not open")?;
        let end = canvas.log.end;
        let result = f(canvas);
        if canvas.log.end != end {
            let _ = canvas.log.file.try_clone().map(|f| self.disk.send(f));
            self.flow(canvas);
        }
        result
    }

    pub fn act(self: &Arc<App>, what: &str, body: &[u8], name: &str) -> Res<Value> {
        // A file that was made, to a place that the person chose; in a folder it needs a name.
        if let Some(to) = what.strip_prefix("write/") {
            let to = self.chosen.lock().unwrap().get(to.parse::<usize>()?).cloned().ok_or("nobody chose that place")?;
            let to = if name.is_empty() { to } else { free(&to, name) };
            fs::write(&to, body).map_err(|e| format!("{}: {e}", to.display()))?;
            return Ok(to.to_string_lossy().into());
        }
        if what == "pdf" {
            return crate::pdf::read(body, 50);
        }
        if let Some(c) = what.strip_prefix("font/") {
            return self.with(c.parse()?, |canvas| crate::fonts::take(canvas, name, body));
        }
        // A picture or font comes as its bytes; everything else as JSON.
        if let Some(c) = what.strip_prefix("asset/") {
            return self.with(c.parse()?, |canvas| Ok(format!("asset:{}", canvas.log.keep(name, body)?).into()));
        }
        let ask: Value = serde_json::from_slice(body).unwrap_or_default();
        let c = ask["c"].as_u64().unwrap_or(u64::MAX) as usize;
        let id = |key: &str| TreeID::try_from(ask[key].as_str().unwrap_or_default()).map_err(|_| "no such part");
        // What changes a canvas by another way than `edit`.
        if matches!(what, "rewrite" | "restore" | "rename-token" | "import" | "setting") {
            self.may(c, &[json!(["set"])])?;
        }
        Ok(match what {
            "open" => {
                let Some(path) = ask["path"].as_str().map(PathBuf::from).or_else(|| self.first.clone()) else { return Ok(Value::Null) };
                // Only the program itself may be started with a file that is not there yet.
                if ask["path"].is_string() && !path.exists() {
                    return Err(format!("{} is not there any more.", path.display()).into());
                }
                let c = self.open(&path)?;
                self.in_front(c);
                let outline = self.with(c, |canvas| Ok(canvas.outline()))?;
                (self.tell)(Do::Title(outline["name"].as_str().unwrap_or_default().into()));
                json!({ "c": c, "picture": self.picture(&std::path::absolute(&path)?).exists(), "path": path, "outline": outline, "online": self.with(c, |canvas| Ok(canvas.online()))? })
            }
            "close" => {
                self.all().get_mut(c).map(|c| c.take());
                Value::Null
            }
            "edit" => {
                let things_text = kept(&ask["things"].to_string());
                let things: Value = serde_json::from_str(&things_text)?;
                let things = things.as_array().ok_or("nothing to do")?;
                if !self.may(c, things)? {
                    return Ok(json!({ "made": [], "changed": {} }));
                }
                // Out of another canvas: its pictures come along.
                self.bring(c, &things_text, ask["from"].as_str().map(Path::new))?;
                let done = self.with(c, |canvas| canvas.edit(things, "me"))?;
                // From the window of a prototype: the canvas has to hear it too.
                if ask["tell"] == true {
                    (self.tell)(Do::Say(json!({ "c": c, "changed": serde_json::from_str::<Value>(&shown(&done["changed"].to_string()))? })));
                }
                done
            }
            "as-one" => {
                self.with(c, |canvas| canvas.as_one(ask["on"] == true))?;
                Value::Null
            }
            // Another canvas, without showing it: its components to choose from, and its frames.
            "peek" => {
                let from = self.open(Path::new(ask["path"].as_str().ok_or("from where?")?))?;
                let (all, outline) = self.with(from, |canvas| Ok((canvas.components(), canvas.outline())))?;
                let frames: Vec<&Value> = outline["pages"].as_array().into_iter().flatten().flat_map(|p| p["frames"].as_array().into_iter().flatten()).collect();
                json!({ "c": from, "all": all, "frames": frames })
            }
            // A rule or another short text as it was.
            "then" => self.with(c, |canvas| Ok(canvas.back_then(id("id")?, ask["v"].as_str().unwrap_or_default())?.1))?,
            "import" => {
                let from = self.open(Path::new(ask["path"].as_str().ok_or("from where?")?))?;
                let wanted: Vec<&str> = ask["names"].as_array().into_iter().flatten().filter_map(|n| n.as_str()).collect();
                self.import(from, c, &|n| ask["names"].is_null() || wanted.contains(&n), ask["style"] == true, "me")?
            }
            "icons" => crate::agents::icons(&ask["words"].as_str().unwrap_or_default().to_lowercase().split_whitespace().map(String::from).collect::<Vec<_>>(), 200).into(),
            "notes" => self.with(c, |canvas| Ok(json!({ "rules": canvas.notes("rules", "rule"), "decisions": canvas.notes("decisions", "decision"), "changes": canvas.changes(60)?, "me": canvas.my_name() })))?,
            // The line that connects an agent.
            "agent-line" => json!(std::env::current_exe()?),
            "undo" | "redo" => {
                self.may(c, &[])?;
                self.with(c, |canvas| canvas.undo(what == "redo"))?
            }
            "comments" => self.with(c, |canvas| Ok(canvas.comments()))?,
            "wake" | "add" | "answer" | "remove" | "rename-me" | "shares" | "share" | "accept" | "decline" | "here" => self.people(what, &ask)?,
            "layers" => self.with(c, |canvas| Ok(canvas.layers(id("frame")?)))?,
            "html" => self.with(c, |canvas| {
                if let Some(html) = ask["id"].as_str().filter(|i| i.contains('/')).and_then(|i| canvas.doc.within(i)) {
                    return Ok(html.into());
                }
                let part = id("id")?;
                // `whole`: a file that needs nothing else, with its pictures and fonts in it.
                if ask["whole"] == true {
                    return Ok(canvas.whole(part).into());
                }
                // `source`: to change, and to give back.
                if ask["source"] == true {
                    return Ok(canvas.doc.source(part).into());
                }
                Ok(if canvas.frame_of(part) == Some(part) { canvas.page(part, false, "") } else { canvas.doc.outer(part, false) }.into())
            })?,
            "rewrite" => self.with(c, |canvas| canvas.rewrite(id("id")?, &kept(ask["html"].as_str().unwrap_or_default()), "me"))?,
            "components" => self.with(c, |canvas| Ok(canvas.components()))?,
            "copy" => self.with(c, |canvas| Ok(canvas.copy_of(id("id")?)))?,
            // The part at the top that holds tokens, themes or fonts. Made without a step to undo.
            "top" => self.with(c, |canvas| {
                let kind = ask["kind"].as_str().filter(|k| ["tokens", "themes", "fonts", "settings", "comments", "rules", "decisions"].contains(k)).ok_or("what?")?;
                Ok(canvas.home(kind)?.to_string().into())
            })?,
            "find" => {
                let on = |k: &str| ask[k] == true;
                self.with(c, |canvas| Ok(canvas.find(ask["words"].as_str().unwrap_or_default(), ask["kind"].as_str().unwrap_or("all"), on("case"), on("whole"))))?
            }
            "versions" => self.with(c, |canvas| Ok(canvas.versions(id("id")?, 50)?.into()))?,
            "restore" => self.with(c, |canvas| {
                let part = id("id")?;
                canvas.edit(&[json!(["back", part.to_string(), ask["v"]])], "me")
            })?,
            "families" => crate::fonts::families(),
            "computer-font" => self.with(c, |canvas| crate::fonts::from_computer(canvas, ask["name"].as_str().unwrap_or_default()))?,
            // The only two things that go to the internet, and only when asked for by name.
            "google-font" => {
                let got = crate::fonts::google(ask["name"].as_str().unwrap_or_default(), ask["axes"].as_str().unwrap_or("wght@400;700"))?;
                self.with(c, |canvas| got.into_iter().map(|(mut f, bytes)| { f["asset"] = canvas.log.keep("font/woff2", &bytes)?.into(); Ok(f) }).collect::<Res<Vec<Value>>>().map(Value::from))?
            }
            "me" => {
                let name = ask["name"].as_str().unwrap_or_default().to_string();
                self.all().iter_mut().flatten().for_each(|c| c.call_me(&name));
                *self.me.lock().unwrap() = name;
                Value::Null
            }
            "outline" => self.with(c, |canvas| Ok(canvas.outline()))?,
            "who" => json!(*self.me.lock().unwrap()),
            "links" => self.with(c, |canvas| Ok(canvas.links()))?,
            "play" => {
                (self.tell)(Do::Play(format!("{HOME}play?{}", ask["with"].as_str().unwrap_or_default())));
                Value::Null
            }
            "player" => {
                (self.tell)(Do::Player(if ask["do"] == "full" { "full" } else { "close" }));
                Value::Null
            }
            // In the person's own browser.
            "web" => {
                web(ask["url"].as_str().unwrap_or_default())?;
                Value::Null
            }
            "tokens" => self.with(c, |canvas| Ok(canvas.tokens()))?,
            "rename-token" => self.with(c, |canvas| canvas.rename_token(id("id")?, ask["name"].as_str().unwrap_or_default(), "me"))?,
            "files" => {
                if ask["home"] == true { (self.tell)(Do::Title(crate::NAME.into())) }
                self.files(&ask["also"])?
            }
            "new" => {
                fs::create_dir_all(&self.home)?;
                let path = free(&self.home, &format!("{}.design", ask["name"].as_str().unwrap_or("Untitled")));
                Canvas::open(&path)?;
                json!(path)
            }
            "rename" | "duplicate" | "trash" => self.file(what, Path::new(ask["path"].as_str().ok_or("which file?")?), ask["name"].as_str().unwrap_or_default())?,
            // For links: the name of a canvas that stays, where it is, and where a part of it stands.
            "name" => self.with(c, |canvas| {
                if canvas.id().is_none() { canvas.set_id(&random())? }
                Ok(json!(canvas.id()))
            })?,
            "where" => {
                let wanted = ask["id"].as_str().ok_or("which?")?;
                let known = self.together.lock().unwrap().place(wanted).filter(|p| p.exists());
                let open = || self.all().iter().flatten().find(|c| c.id().as_deref() == Some(wanted)).map(|c| c.path.clone());
                let all = || fs::read_dir(&self.home).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "design"))
                    .find(|p| Canvas::open(p).is_ok_and(|c| c.id().as_deref() == Some(wanted)));
                json!(known.or_else(open).or_else(all))
            }
            "stands" => self.with(c, |canvas| {
                let part = TreeID::try_from(ask["id"].as_str().and_then(|i| i.split('/').next()).unwrap_or_default()).map_err(|_| "no such part")?;
                let frame = canvas.frame_of(part).ok_or("it stands nowhere")?;
                Ok(json!({ "frame": frame.to_string(), "page": canvas.stands(frame)?.0.to_string() }))
            })?,
            // Statuses of its own, and who may approve.
            "setting" => {
                let key = ask["key"].as_str().filter(|k| matches!(*k, "statuses" | "approvers")).ok_or("no such setting")?;
                self.with(c, |canvas| {
                    canvas.setting(key, Some(&*ask["value"].to_string()).filter(|v| v.len() > 2 && *v != "null"))?;
                    Ok(json!({ "outline": canvas.outline() }))
                })?
            }
            "online" => self.with(c, |canvas| canvas.allow(ask["on"] == true))?.into(),
            "theme" => {
                (self.tell)(Do::Theme(ask["look"].as_str().unwrap_or_default().into(), ask["dark"] == true));
                Value::Null
            }
            "window" => {
                (self.tell)(Do::Window(ask["what"].as_str().unwrap_or_default().into()));
                Value::Null
            }
            "menus" => {
                (self.tell)(Do::Menus(ask));
                Value::Null
            }
            "ready" => {
                (self.tell)(Do::Ready);
                say(&format!("READY {} {}", self.start.elapsed().as_millis(), ask));
                Value::Null
            }
            "say" => {
                say(&String::from_utf8_lossy(body));
                Value::Null
            }
            "quit" => {
                (self.tell)(Do::Quit);
                Value::Null
            }
            _ => return Err(format!("{what}?").into()),
        })
    }

    /// The number of the canvas in front.
    pub fn front(&self) -> Option<usize> {
        self.front.lock().unwrap().filter(|c| self.all().get(*c).is_some_and(|c| c.is_some()))
    }
    pub fn in_front(&self, c: usize) {
        *self.front.lock().unwrap() = Some(c);
    }
    /// Pictures and fonts that this text names and the canvas does not have, taken over from the canvas they come from, or any that is open.
    fn bring(&self, c: usize, text: &str, from: Option<&Path>) -> Res<()> {
        let names: Vec<String> = text.split("asset:").skip(1).filter_map(|r| r.get(..64)).map(String::from).collect();
        for name in names {
            if self.with(c, |canvas| Ok(canvas.log.has(&name)))? {
                continue;
            }
            let found = self.all().iter_mut().flatten().find_map(|o| o.log.asset(&name)).or_else(|| Canvas::open(from?).ok()?.log.asset(&name));
            if let Some((kind, bytes)) = found {
                self.with(c, |canvas| Ok(canvas.log.keep(&kind, &bytes)?))?;
            }
        }
        Ok(())
    }
    /// Copies components from one canvas into another, with the tokens and pictures they use. What was copied before is brought up to date.
    /// `style`: also all other tokens, the themes, fonts and rules.
    pub fn import(&self, from: usize, to: usize, wanted: &dyn Fn(&str) -> bool, style: bool, who: &str) -> Res<Value> {
        if from == to {
            return Err("That is the same canvas.".into());
        }
        let (origin, list, tokens) = self.with(from, |canvas| {
            if canvas.id().is_none() { canvas.set_id(&random())? }
            let all = canvas.components();
            let list: Vec<(String, String, String)> = all.as_array().into_iter().flatten().filter(|o| o["gone"] != true && o["name"].as_str().is_some_and(wanted))
                .filter_map(|o| Some((o["id"].as_str()?.to_string(), o["name"].as_str()?.to_string(), canvas.doc.outer(TreeID::try_from(o["id"].as_str()?).ok()?, false)))).collect();
            let mut tokens = canvas.tokens();
            tokens["rules"] = canvas.notes("rules", "rule");
            Ok((canvas.id().unwrap(), list, tokens))
        })?;
        let (mut things, mut names) = (vec![], vec![]);
        let html: String = list.iter().map(|l| &*l.2).collect();
        self.bring(to, &html, None)?;
        let (have, shelf) = self.with(to, |canvas| Ok((canvas.components(), if list.is_empty() { String::new() } else { canvas.shelf()? })))?;
        let mut mine = self.with(to, |canvas| Ok(canvas.tokens()))?;
        mine["rules"] = self.with(to, |canvas| Ok(canvas.notes("rules", "rule")))?;
        for (list, kind) in [("tokens", "token"), ("themes", "theme"), ("fonts", "font"), ("rules", "rule")] {
            let home = self.with(to, |canvas| Ok(canvas.home(list)?.to_string()))?;
            for t in tokens[list].as_array().into_iter().flatten() {
                let used = style || list == "tokens" && t["name"].as_str().is_some_and(|n| html.contains(&format!("var(--{n})")));
                let same = |m: &&Value| m["name"] == t["name"] && (list != "fonts" || m["asset"] == t["asset"]);
                let old = mine[list].as_array().into_iter().flatten().find(same);
                // Asked for the whole style, a value that is another one there comes along.
                if let Some(old) = old.filter(|_| style) {
                    let new: serde_json::Map<String, Value> = t.as_object().into_iter().flatten().filter(|(k, v)| *k != "id" && old[*k] != **v).map(|(k, v)| (k.clone(), v.clone())).collect();
                    if !new.is_empty() { things.push(json!(["set", old["id"], new])) }
                } else if used && old.is_none() {
                    if let Some(asset) = t["asset"].as_str() {
                        self.bring(to, &format!("asset:{asset}"), None)?;
                    }
                    let mut values = t.clone();
                    values.as_object_mut().map(|v| v.remove("id"));
                    things.push(json!(["part", home, kind, values]));
                }
            }
        }
        for (id, name, html) in list {
            let mark = format!("{origin}/{id}");
            match have.as_array().into_iter().flatten().find(|h| h["from"] == *mark).and_then(|h| h["id"].as_str()) {
                Some(old) => things.push(json!(["become", old, html])),
                None => things.push(json!(["add", format!("{shelf}#body"), null, html])),
            }
            things.push(json!(["set", format!("={}", things.len() - 1), { "@data-o-from": mark, "$position": null, "$left": null, "$top": null }]));
            names.push(name);
        }
        let done = self.with(to, |canvas| canvas.edit(&things, who))?;
        Ok(json!({ "names": names, "changed": done["changed"] }))
    }

    /// Opens a canvas, or finds the one that is open already: one file never stands open twice.
    pub fn open(&self, path: &Path) -> Res<usize> {
        if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
            fs::create_dir_all(dir)?;
        }
        let path = std::path::absolute(path)?;
        let mut canvases = self.all();
        if let Some(c) = canvases.iter().position(|c| c.as_ref().is_some_and(|c| c.path == path)) {
            return Ok(c);
        }
        let canvas = Canvas::open(&path)?;
        canvas.log.hold()?;
        canvas.call_me(&self.me.lock().unwrap());
        self.moved(&canvas);
        canvases.push(Some(canvas));
        Ok(canvases.len() - 1)
    }
    /// Its number, when it is open.
    pub fn find(&self, path: &Path) -> Option<usize> {
        self.all().iter().position(|c| c.as_ref().is_some_and(|c| c.path == path))
    }

    /// The canvases in our folder, and those from elsewhere that were opened before; the last changed first.
    fn files(&self, also: &Value) -> Res<Value> {
        let mut out = vec![];
        let ours = fs::read_dir(&self.home).into_iter().flatten().flatten().map(|e| e.path());
        let others = also.as_array().into_iter().flatten().filter_map(|p| p.as_str()).map(PathBuf::from).filter(|p| p.parent() != Some(&self.home));
        for path in ours.chain(others).filter(|p| p.extension().is_some_and(|e| e == "design")) {
            let Ok(about) = path.metadata() else { continue };
            let secs = |t: std::io::Result<std::time::SystemTime>| t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).unwrap_or_default().as_secs();
            let picture = self.picture(&path).metadata().map(|m| secs(m.modified())).ok();
            out.push(json!({ "path": path, "name": path.file_stem().unwrap_or_default().to_string_lossy(), "changed": secs(about.modified()), "made": secs(about.created()),
                "picture": picture.map(|at| format!("/picture/{}?{at}", self.picture(&path).file_stem().unwrap().to_string_lossy())) }));
        }
        out.sort_by_key(|f| std::cmp::Reverse(f["changed"].as_u64()));
        Ok(out.into())
    }
    /// Where the small picture of a canvas is kept, for the list.
    fn picture(&self, canvas: &Path) -> PathBuf {
        let name: String = Sha256::digest(canvas.to_string_lossy().as_bytes()).iter().take(16).map(|b| format!("{b:02x}")).collect();
        self.keep.join("pictures").join(name + ".png")
    }
    fn file(&self, what: &str, path: &Path, name: &str) -> Res<Value> {
        let (dir, open) = (path.parent().ok_or("no folder")?, self.find(path));
        // What was drawn last belongs in it first.
        if let Some(c) = open { self.with(c, |canvas| Ok(canvas.log.sync()?))? }
        Ok(match what {
            "rename" => {
                let new = free(dir, &format!("{name}.design"));
                fs::rename(path, &new)?;
                let _ = fs::rename(self.picture(path), self.picture(&new));
                if let Some(canvas) = open.and_then(|c| self.all().get_mut(c).and_then(|c| c.as_mut().map(|c| { c.path = new.clone(); self.moved(c) }))) { canvas }
                json!(new)
            }
            "duplicate" => {
                let new = free(dir, &format!("{} copy.design", path.file_stem().unwrap_or_default().to_string_lossy()));
                fs::copy(path, &new)?;
                let _ = fs::copy(self.picture(path), self.picture(&new));
                // Whoever shares the first does not share the second.
                let mut canvas = Canvas::open(&new)?;
                if canvas.id().is_some() { canvas.set_id(&random())? }
                json!(new)
            }
            _ => {
                if let Some(c) = open { self.all()[c] = None }
                trash(path)?;
                let _ = fs::remove_file(self.picture(path));
                Value::Null
            }
        })
    }
}

fn web(url: &str) -> Res<()> {
    if !["https://", "http://", "mailto:"].iter().any(|s| url.starts_with(s)) || url.contains(char::is_whitespace) {
        return Err("That is no web address.".into());
    }
    let (program, before): (_, &[&str]) = if cfg!(target_os = "macos") { ("open", &[]) } else if cfg!(windows) { ("rundll32", &["url.dll,FileProtocolHandler"]) } else { ("xdg-open", &[]) };
    std::process::Command::new(program).args(before).arg(url).spawn()?;
    Ok(())
}

/// Into the bin of the system, where it can be taken out again.
fn trash(path: &Path) -> Res<()> {
    #[cfg(target_os = "macos")]
    unsafe {
        use objc2::{class, msg_send, runtime::{AnyObject, Bool}};
        let url: *mut AnyObject = msg_send![class!(NSURL), fileURLWithPath: &*objc2_foundation::NSString::from_str(&path.to_string_lossy())];
        let files: *mut AnyObject = msg_send![class!(NSFileManager), defaultManager];
        let none = std::ptr::null_mut::<*mut AnyObject>();
        let done: Bool = msg_send![files, trashItemAtURL: url, resultingItemURL: none, error: none];
        if !done.as_bool() { return Err("The system did not take it into the bin.".into()) }
    }
    #[cfg(target_os = "linux")]
    {
        use gtk::gio::{Cancellable, File, prelude::FileExt};
        File::for_path(path).trash(None::<&Cancellable>)?;
    }
    #[cfg(windows)]
    unsafe {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::UI::Shell::{FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, SHFILEOPSTRUCTW, SHFileOperationW};
        let from: Vec<u16> = path.as_os_str().encode_wide().chain([0, 0]).collect();
        let mut how: SHFILEOPSTRUCTW = std::mem::zeroed();
        (how.wFunc, how.pFrom, how.fFlags) = (FO_DELETE, from.as_ptr(), (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT) as u16);
        if SHFileOperationW(&mut how) != 0 { return Err("The system did not take it into the bin.".into()) }
    }
    Ok(())
}
