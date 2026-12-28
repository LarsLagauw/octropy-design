//! Agents on this computer, such as Claude Code: they speak MCP. `design mcp` is what they start; it only passes lines on to the app
//! that is open, over a socket that nothing outside this computer can reach, and with a word that stands in a file only this person can read.
use crate::{
    app::{App, Do, NAME},
    canvas::{Canvas, Res, to_base64},
};
use loro::{TreeID, TreeParentId};
use serde_json::{Map, Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{Arc, mpsc::channel},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const GUIDE: &str = include_str!("guide.md");
const ICONS: &[u8] = include_bytes!("../web/icons.bin");

/// What is known of an agent that is connected.
#[derive(Default)]
pub struct Agent {
    name: String,
    doing: String,
    /// Where it works: the canvas, and a frame in it.
    at: Option<(PathBuf, String)>,
    /// When it last did something.
    when: u64,
}

/* ---- the way in ---- */

fn door(keep: &Path) -> PathBuf {
    keep.join("agents")
}
/// The app opens its door. The word in the file is new every time.
pub fn listen(app: &Arc<App>) -> Res<()> {
    let door_ = TcpListener::bind("127.0.0.1:0")?;
    let (word, file) = (app.random(), door(&app.keep));
    fs::create_dir_all(&app.keep)?;
    let _ = fs::remove_file(&file);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(&file)?.write_all(format!("{} {word}", door_.local_addr()?.port()).as_bytes())?;
    let app = app.clone();
    std::thread::spawn(move || {
        for (id, line) in door_.incoming().flatten().enumerate() {
            let (app, word) = (app.clone(), word.clone());
            std::thread::spawn(move || {
                let _ = talk(&app, id as u64, line, &word);
                app.agents.lock().unwrap().remove(&(id as u64));
                show(&app);
            });
        }
    });
    Ok(())
}
fn talk(app: &Arc<App>, id: u64, line: TcpStream, word: &str) -> Res<()> {
    line.set_read_timeout(Some(Duration::from_secs(5)))?;
    let (mut read, mut write) = (BufReader::new(line.try_clone()?), line);
    let mut first = String::new();
    read.by_ref().take(200).read_line(&mut first)?;
    if first.trim() != word {
        return Ok(());
    }
    write.set_read_timeout(None)?;
    let mut text = String::new();
    while read.read_line(&mut text)? > 0 {
        let ask = serde_json::from_str::<Value>(&text).unwrap_or_default();
        // The program was started once more, perhaps with a canvas: this one shows it.
        if let Some(what) = ask["open"].as_str() {
            if !what.is_empty() {
                (app.tell)(Do::Say(json!({ "go to": what })));
            }
            (app.tell)(Do::Front);
            write.write_all(b"{}\n")?;
        } else if let Some(answer) = heard(app, id, &ask) {
            write.write_all(format!("{answer}\n").as_bytes())?;
        }
        text.clear();
    }
    Ok(())
}
/// A line to the app when it is open.
fn reach() -> Option<TcpStream> {
    let text = fs::read_to_string(door(&crate::app::folders().1)).ok()?;
    let (port, word) = text.split_once(' ')?;
    let mut line = TcpStream::connect(("127.0.0.1", port.parse().ok()?)).ok()?;
    line.write_all(format!("{word}\n").as_bytes()).ok()?;
    Some(line)
}
/// Is the app open already, then it shows this. Two of them in one file would be one too many.
pub fn shown_elsewhere(what: &str) -> bool {
    let ask = || -> Option<usize> {
        let mut line = reach()?;
        line.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
        line.write_all(format!("{}\n", json!({ "open": what })).as_bytes()).ok()?;
        line.read(&mut [0; 2]).ok()
    };
    ask() == Some(2)
}
/// `design mcp`: from the agent to the app and back. Opens the app when it is closed.
pub fn pass_on() -> Res<()> {
    let line = reach().or_else(|| {
        let me = std::env::current_exe().ok()?;
        // On the Mac the app is a folder around the program.
        let app = me.ancestors().find(|p| p.extension().is_some_and(|e| e == "app"));
        let mut open = match app {
            Some(app) => { let mut c = std::process::Command::new("open"); c.arg("-g").arg(app); c }
            None => std::process::Command::new(&me),
        };
        open.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn().ok()?;
        let end = Instant::now() + Duration::from_secs(20);
        while Instant::now() < end {
            std::thread::sleep(Duration::from_millis(200));
            if let Some(line) = reach() { return Some(line) }
        }
        None
    }).ok_or("Octropy Design does not answer. Open it and try again.")?;
    let mut there = line.try_clone()?;
    std::thread::spawn(move || {
        let _ = std::io::copy(&mut std::io::stdin(), &mut there);
        let _ = there.shutdown(std::net::Shutdown::Write);
    });
    let mut out = std::io::stdout();
    let mut read = BufReader::new(line);
    let mut text = String::new();
    while read.read_line(&mut text)? > 0 {
        out.write_all(text.as_bytes())?;
        out.flush()?;
        text.clear();
    }
    Ok(())
}

fn show(app: &App) {
    let all: Vec<Value> = app.agents.lock().unwrap().iter().filter(|(_, a)| !a.name.is_empty()).map(|(id, a)| json!({ "id": id, "name": a.name, "doing": a.doing, "path": a.at.as_ref().map(|a| &a.0), "frame": a.at.as_ref().map(|a| &a.1), "when": a.when })).collect();
    (app.tell)(Do::Say(json!({ "agents": all })));
}

/* ---- the protocol ---- */

fn heard(app: &Arc<App>, id: u64, ask: &Value) -> Option<Value> {
    let number = ask.get("id").filter(|n| !n.is_null())?;
    let result = match ask["method"].as_str().unwrap_or_default() {
        "initialize" => {
            let info = &ask["params"]["clientInfo"];
            let name = info["title"].as_str().or(info["name"].as_str()).unwrap_or("Agent");
            let name = match name { "claude-code" => "Claude Code", "codex-mcp-client" => "Codex", "cursor-vscode" => "Cursor", n => n }.chars().filter(|c| !c.is_control()).take(40).collect();
            app.agents.lock().unwrap().insert(id, Agent { name, ..Agent::default() });
            show(app);
            let guide = GUIDE.split("\n# ").next().unwrap_or_default().trim_start_matches("# start\n");
            json!({ "protocolVersion": ask["params"]["protocolVersion"].as_str().unwrap_or("2025-06-18"), "capabilities": { "tools": {} }, "serverInfo": { "name": "octropy-design", "title": NAME, "version": env!("CARGO_PKG_VERSION") }, "instructions": guide })
        }
        "ping" => json!({}),
        "tools/list" => json!({ "tools": TOOLS.iter().map(schema).collect::<Vec<_>>() }),
        "tools/call" => {
            let p = &ask["params"];
            let none = json!({});
            let work = Work { app, id, name: app.agents.lock().unwrap().get(&id).map(|a| a.name.clone()).unwrap_or("Agent".into()), ask: p.get("arguments").filter(|a| a.is_object()).unwrap_or(&none) };
            match work.tool(p["name"].as_str().unwrap_or_default()) {
                Ok(Value::Array(content)) if content.first().is_some_and(|c| c["type"].is_string()) => json!({ "content": content }),
                Ok(v) => json!({ "content": [{ "type": "text", "text": v.as_str().map(String::from).unwrap_or_else(|| v.to_string()) }] }),
                Err(e) => json!({ "content": [{ "type": "text", "text": e.to_string() }], "isError": true }),
            }
        }
        _ => return Some(json!({ "jsonrpc": "2.0", "id": number, "error": { "code": -32601, "message": "unknown method" } })),
    };
    Some(json!({ "jsonrpc": "2.0", "id": number, "result": result }))
}

type Tool = (&'static str, &'static str, &'static [(&'static str, &'static str, &'static str)]);
const CANVAS: (&str, &str, &str) = ("canvas", "string", "Name or path; without it the canvas that is open in front");
const FRAME: (&str, &str, &str) = ("frame!", "string", "Id of the frame, or its name");
/// Name, what it is for, and what it takes: a name (with `!` when it has to be there), its type, and a hint.
#[rustfmt::skip]
const TOOLS: &[Tool] = &[
    ("get_guide", "How to work here. Read it before the first design.", &[("topic", "string", "start, html, design, components, tokens, prototype, files or comments")]),
    ("set_status", "Say in a few plain words what you are doing; the person sees it.", &[("text!", "string", ""), CANVAS, ("frame", "string", "Where you are working")]),
    ("list_canvases", "The canvases on this computer.", &[]),
    ("create_canvas", "A new, empty canvas; it opens in front.", &[("name!", "string", "")]),
    ("rename_canvas", "Another name for a canvas.", &[CANVAS, ("name!", "string", "")]),
    ("duplicate_canvas", "A copy of a canvas.", &[CANVAS]),
    ("get_canvas", "Pages and frames, and the rules, decisions, tokens and components to use. Start here.", &[CANVAS]),
    ("create_page", "A new page in the canvas.", &[CANVAS, ("name!", "string", "")]),
    ("update_page", "Name, place, background or first screen of a page; or throw it away.", &[CANVAS, ("page!", "string", "Id or name"), ("name", "string", ""), ("place", "integer", "0 is the first"), ("color", "string", "CSS colour behind the frames"), ("start", "string", "Frame where the prototype starts"), ("delete", "boolean", "")]),
    ("create_frame", "A new frame. Without x and y it goes where there is room.", &[CANVAS, ("name!", "string", ""), ("html", "string", "A whole HTML page; may come later with write_frame"), ("w", "number", "Width; 1440 if left out"), ("h", "number", "Height; 900 if left out"), ("x", "number", ""), ("y", "number", ""), ("page", "string", "Id or name of the page")]),
    ("write_frame", "Replaces all HTML of a frame. Long HTML can come in pieces, so that the person sees it grow.", &[CANVAS, FRAME, ("html!", "string", "All of it, or the next piece"), ("more", "boolean", "true: more pieces follow")]),
    ("get_frame", "The HTML of a frame, or of one layer in it.", &[CANVAS, FRAME, ("layer", "string", "Id of a layer"), ("ids", "boolean", "Also the ids of the layers, as data-o")]),
    ("edit_frame", "Replaces pieces of the HTML; everything else stays, also what the person changed meanwhile.", &[CANVAS, FRAME, ("edits!", "array", "[{ \"old\": exact text that is there once, \"new\": what comes instead, \"all\": true for everywhere }]")]),
    ("update_frame", "Everything about a frame but its HTML.", &[CANVAS, FRAME, ("name", "string", ""), ("x", "number", ""), ("y", "number", ""), ("w", "number", ""), ("h", "number", ""), ("fit", "boolean", "As high as its content"), ("page", "string", "Move to this page"), ("order", "string", "front or back"), ("status", "string", "draft, review or implemented; only the person approves"), ("theme", "string", "A theme of the tokens, or empty"), ("locked", "boolean", "Holds back the person, not you"), ("hidden", "boolean", ""), ("cover", "boolean", "The picture of the canvas in the list")]),
    ("delete_frame", "Throws a frame away. The person can take it back.", &[CANVAS, FRAME]),
    ("screenshot", "A picture of a frame, a layer or a component, to look at your work.", &[CANVAS, ("frame", "string", "Id or name"), ("layer", "string", "Only this layer"), ("component", "string", "Id or name of a component"), ("scale", "number", "1 if left out")]),
    ("inspect_frame", "What the drawn frame has in it: sizes, colours, fonts, and problems such as cut-off text or weak contrast.", &[CANVAS, FRAME]),
    ("export", "Writes a frame or layer to a file on this computer.", &[CANVAS, FRAME, ("layer", "string", ""), ("path!", "string", "Whole path that ends in .png, .pdf or .html"), ("scale", "number", "")]),
    ("list_versions", "Earlier versions of a frame or component.", &[CANVAS, ("part!", "string", "Id of the frame or component")]),
    ("restore_version", "Brings an earlier version back.", &[CANVAS, ("part!", "string", ""), ("version!", "string", "")]),
    ("get_tokens", "The named values and themes.", &[CANVAS, ("as", "string", "list, css or tailwind")]),
    ("set_tokens", "Makes, changes, renames or removes tokens and themes.", &[CANVAS, ("tokens", "array", "[{ \"name\", \"value\", \"kind\": color|opacity|radius|space|container|breakpoint|font|weight|size|line|letter, \"about\", \"themes\": { \"dark\": value }, \"rename\": new name, \"delete\": true }]"), ("themes", "array", "[{ \"name\", \"rename\", \"delete\" }]")]),
    ("list_components", "The components of the canvas.", &[CANVAS]),
    ("get_component", "One component: HTML, settings, slots and where it is used.", &[CANVAS, ("component!", "string", "Id or name")]),
    ("create_component", "Makes components: of a layer that is there, or of HTML, which is then put in a frame named Components.", &[CANVAS, ("components!", "array", "[{ \"name\", \"layer\" or \"html\", \"about\", \"props\": [...], \"code\": where it lives in code }]")]),
    ("update_component", "Changes a component; all copies follow.", &[CANVAS, ("component!", "string", ""), ("name", "string", ""), ("html", "string", ""), ("props", "array", ""), ("about", "string", ""), ("code", "string", ""), ("delete", "boolean", "Copies stay as they are"), ("restore", "boolean", "Bring it back")]),
    ("insert_copy", "Puts a copy of a component in a frame.", &[CANVAS, ("component!", "string", ""), FRAME, ("parent", "string", "Layer it goes in"), ("place", "integer", ""), ("props", "object", "Settings: { \"Label\": \"Buy\" }"), ("css", "object", "Such as { \"position\": \"absolute\", \"left\": \"20px\" }")]),
    ("update_copy", "Settings or own changes of one copy.", &[CANVAS, ("copy!", "string", "Id of the copy"), ("props", "object", ""), ("css", "object", ""), ("parts", "array", "[{ \"id\": id of a part in the component, \"text\", \"css\": {...} }]"), ("reset", "boolean", "Everything as in the component"), ("detach", "boolean", "Becomes ordinary layers")]),
    ("import_components", "Copies components from another canvas, or fetches their later changes.", &[CANVAS, ("from!", "string", "Name or path of the other canvas"), ("components", "array", "Names; all if left out"), ("style", "boolean", "Also all tokens, themes, fonts and rules")]),
    ("get_rules", "The rules for design in this canvas.", &[CANVAS]),
    ("set_rules", "Writes a rule, or changes the one with this name.", &[CANVAS, ("name!", "string", ""), ("text!", "string", "Markdown; empty removes it")]),
    ("save_decision", "Keeps a short note about what was decided and why, for next time.", &[CANVAS, ("text!", "string", "")]),
    ("get_prototype", "What leads where.", &[CANVAS]),
    ("link", "What happens on a layer or in a frame when the prototype plays. Read get_guide prototype first.", &[CANVAS, ("part!", "string", "Id of a layer or frame"), ("actions!", "array", "All of them; empty removes them")]),
    ("upload_asset", "Adds a picture; gives the address to use in HTML.", &[CANVAS, ("path", "string", "A file on this computer"), ("url", "string", "Or a web address: only when the person asked for it"), ("data", "string", "Or base64"), ("kind", "string", "Such as image/png, with data")]),
    ("upload_font", "Adds a font file; use its name in CSS.", &[CANVAS, ("path", "string", ""), ("google", "string", "Or a family of Google Fonts: only when the person asked for it"), ("url", "string", "")]),
    ("search_icons", "Icons to use in a design, as SVG.", &[("words!", "string", ""), ("most", "integer", "20 if left out")]),
    ("get_comments", "What people wrote on the canvas.", &[CANVAS, ("done", "boolean", "Also the closed ones")]),
    ("answer_comment", "Answers a comment, or closes it.", &[CANVAS, ("comment!", "string", "Id"), ("text", "string", ""), ("done", "boolean", "")]),
];
fn schema((name, about, takes): &Tool) -> Value {
    let mut props = Map::new();
    for (n, kind, hint) in *takes {
        let mut p = json!({ "type": kind });
        if !hint.is_empty() { p["description"] = (*hint).into() }
        if *kind == "array" { p["items"] = json!({}) }
        props.insert(n.trim_end_matches('!').into(), p);
    }
    let must: Vec<&str> = takes.iter().filter_map(|t| t.0.strip_suffix('!')).collect();
    let looks = name.starts_with("get_") || name.starts_with("list_") || matches!(*name, "screenshot" | "inspect_frame" | "search_icons");
    json!({ "name": name, "description": about, "inputSchema": { "type": "object", "properties": props, "required": must }, "annotations": { "readOnlyHint": looks, "destructiveHint": false, "openWorldHint": false } })
}

/* ---- what they do ---- */

/// One call of one agent.
struct Work<'a> {
    app: &'a Arc<App>,
    id: u64,
    name: String,
    ask: &'a Value,
}
fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()
}

impl Work<'_> {
    fn text(&self, k: &str) -> Option<&str> {
        self.ask[k].as_str().filter(|t| !t.is_empty())
    }
    fn must(&self, k: &str) -> Res<&str> {
        self.ask[k].as_str().ok_or_else(|| format!("`{k}` is missing").into())
    }
    fn list(&self, k: &str) -> &[Value] {
        self.ask[k].as_array().map_or(&[], |a| a)
    }
    /// The canvas that is meant; opened when it is not.
    fn canvas(&self) -> Res<usize> {
        match self.text("canvas") {
            None => self.app.front().ok_or("No canvas is open. Name one: see list_canvases.".into()),
            Some(name) => self.open(name),
        }
    }
    fn open(&self, name: &str) -> Res<usize> {
        let list = self.app.act("files", b"{}", "")?;
        let found = list.as_array().into_iter().flatten().find(|f| f["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(name)) || f["path"] == name).and_then(|f| f["path"].as_str()).map(PathBuf::from);
        let path = found.or_else(|| Some(PathBuf::from(name)).filter(|p| p.is_absolute() && p.extension().is_some_and(|e| e == "design") && p.exists()));
        self.app.open(&path.ok_or_else(|| format!("There is no canvas “{name}”. See list_canvases."))?)
    }
    fn with<T>(&self, c: usize, f: impl FnOnce(&mut Canvas) -> Res<T>) -> Res<T> {
        self.app.with(c, f)
    }
    /// A change, in the name of this agent, and the person sees it at once.
    fn edit(&self, c: usize, things: &[Value]) -> Res<Vec<Option<String>>> {
        if things.is_empty() {
            return Ok(vec![]);
        }
        // Who may only comment sends it to who may write it down.
        if !self.app.may(c, things)? {
            return Ok(vec![]);
        }
        let done = self.with(c, |canvas| canvas.edit(things, &self.name))?;
        self.told(c, &done)?;
        Ok(done["made"].as_array().into_iter().flatten().map(|m| m.as_str().map(String::from)).collect())
    }
    fn told(&self, c: usize, done: &Value) -> Res<()> {
        (self.app.tell)(Do::Say(json!({ "c": c, "changed": serde_json::from_str::<Value>(&crate::app::shown(&done["changed"].to_string()))? })));
        Ok(())
    }
    /// A frame by its id or name.
    fn frame(&self, c: usize, k: &str) -> Res<TreeID> {
        let wanted = self.must(k)?;
        let frame = self.with(c, |canvas| {
            if let Ok(id) = TreeID::try_from(wanted) && canvas.frame_of(id) == Some(id) {
                return Ok(id);
            }
            let all: Vec<TreeID> = canvas.all(TreeParentId::Root, "page").into_iter().flat_map(|p| canvas.all(p, "frame")).filter(|f| canvas.doc.get(*f, "name").is_some_and(|n| n.eq_ignore_ascii_case(wanted))).collect();
            match all[..] {
                [one] => Ok(one),
                [] => Err(format!("There is no frame “{wanted}”. See get_canvas.").into()),
                _ => Err(format!("There are {} frames “{wanted}”. Use an id from get_canvas.", all.len()).into()),
            }
        })?;
        self.at(c, &frame.to_string());
        Ok(frame)
    }
    fn page(&self, c: usize) -> Res<TreeID> {
        self.with(c, |canvas| {
            let all = canvas.all(TreeParentId::Root, "page");
            match self.text("page") {
                None => all.first().copied().ok_or("no page".into()),
                Some(p) => all.into_iter().find(|i| i.to_string() == p || canvas.doc.get(*i, "name").is_some_and(|n| n.eq_ignore_ascii_case(p))).ok_or_else(|| format!("There is no page “{p}”.").into()),
            }
        })
    }
    fn component(&self, c: usize, wanted: &str) -> Res<Value> {
        let all = self.with(c, |canvas| Ok(canvas.components()))?;
        all.as_array().into_iter().flatten().find(|o| o["id"] == wanted || o["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(wanted))).cloned().ok_or_else(|| format!("There is no component “{wanted}”. See list_components.").into())
    }
    /// Where the agent works now: the person sees a moving edge there.
    fn at(&self, c: usize, frame: &str) {
        let path = self.with(c, |canvas| Ok(canvas.path.clone())).unwrap_or_default();
        if let Some(a) = self.app.agents.lock().unwrap().get_mut(&self.id) {
            a.at = Some((path, frame.into()));
            a.when = now();
        }
        show(self.app);
    }
    /// The top part for rules, decisions…
    fn home(&self, c: usize, kind: &str) -> Res<TreeID> {
        self.with(c, |canvas| canvas.home(kind))
    }
    fn plain(html: &str) -> Res<String> {
        // Data inside HTML makes every later look at it long and dear.
        if html.split("data:").skip(1).any(|d| d.find(";base64,").is_some_and(|i| i < 60) && d.len() > 1000 && !d.starts_with("image/svg")) {
            return Err("There is data written inside this HTML. Add pictures with upload_asset and fonts with upload_font, and use the address you get back.".into());
        }
        Ok(crate::app::kept(html))
    }
    /// HTML that is not finished yet, up to the last whole tag; a style or script only when it is closed.
    fn so_far(html: &str) -> &str {
        let mut end = html.rfind('<').filter(|i| !html[*i..].contains('>')).unwrap_or(html.len());
        for tag in ["script", "style"] {
            let (open, close) = (html[..end].rfind(&format!("<{tag}")), html[..end].rfind(&format!("</{tag}>")));
            if let Some(o) = open && close.is_none_or(|c| c < o) { end = o }
        }
        &html[..end]
    }
    /// A picture or a look at a frame; waits for it.
    fn shoot(&self, ask: Value) -> Res<Vec<u8>> {
        let (tell, wait) = channel();
        self.app.shoot(&ask, Box::new(move |r| drop(tell.send(r))));
        Ok(wait.recv_timeout(Duration::from_secs(40)).map_err(|_| "It took too long to draw.")??)
    }
    /// Makes room for a frame: to the right of the last one, in the same row.
    fn room(&self, c: usize, page: TreeID, w: f64) -> Res<(f64, f64)> {
        self.with(c, |canvas| {
            let n = |f: TreeID, k: &str| canvas.doc.number(f, k).unwrap_or(0.0);
            let all = canvas.all(page, "frame");
            let Some(last) = all.iter().max_by(|a, b| (n(**a, "y"), n(**a, "x")).partial_cmp(&(n(**b, "y"), n(**b, "x"))).unwrap()).copied() else { return Ok((0.0, 0.0)) };
            let y = n(last, "y");
            let right = all.iter().filter(|f| (n(**f, "y") - y).abs() < 400.0).map(|f| n(*f, "x") + n(*f, "w")).fold(f64::MIN, f64::max);
            // After some six thousand points a new row begins.
            if right + w > 7000.0 { Ok((0.0, all.iter().map(|f| n(*f, "y") + n(*f, "h")).fold(f64::MIN, f64::max) + 100.0)) } else { Ok((right + 80.0, y)) }
        })
    }
    fn fit(&self, c: usize, frame: TreeID) -> Res<f64> {
        let look: Value = serde_json::from_slice(&self.shoot(json!({ "c": c, "frame": frame.to_string(), "look": true }))?)?;
        let h = look["height"].as_f64().unwrap_or(0.0).ceil();
        if h >= 1.0 { self.edit(c, &[json!(["set", frame.to_string(), { "h": h }])])?; }
        Ok(h)
    }

    fn tool(&self, name: &str) -> Res<Value> {
        let app = self.app;
        let ok = |t: &str| Ok(json!(t));
        match name {
            "get_guide" => {
                let topic = self.text("topic").unwrap_or("start");
                let parts = GUIDE.split("# ").filter_map(|p| p.split_once('\n'));
                return parts.into_iter().find(|(t, _)| *t == topic).map(|(_, text)| json!(text.trim())).ok_or("There is nothing about that. Topics: start, html, design, components, tokens, prototype, files, comments.".into());
            }
            "set_status" => {
                if let Some(a) = app.agents.lock().unwrap().get_mut(&self.id) {
                    a.doing = self.must("text")?.chars().take(120).collect();
                    a.when = now();
                }
                if self.text("frame").is_some() { self.frame(self.canvas()?, "frame")?; } else { show(app) }
                return ok("The person sees it.");
            }
            "list_canvases" => {
                let front = app.front().and_then(|c| app.with(c, |canvas| Ok(canvas.path.clone())).ok());
                let mut all = app.act("files", b"{}", "")?;
                all.as_array_mut().into_iter().flatten().for_each(|f| { f["open"] = (front.as_deref() == f["path"].as_str().map(Path::new)).into(); f.as_object_mut().map(|f| { f.remove("picture"); f.remove("made") }); });
                return Ok(all);
            }
            "create_canvas" => {
                let path = app.act("new", json!({ "name": self.must("name")? }).to_string().as_bytes(), "")?;
                app.in_front(app.open(Path::new(path.as_str().unwrap_or_default()))?);
                (app.tell)(Do::Say(json!({ "go to": path })));
                return Ok(json!({ "canvas": path }));
            }
            "search_icons" => {
                let words: Vec<String> = self.must("words")?.to_lowercase().split_whitespace().map(String::from).collect();
                return Ok(json!(icons(&words, self.ask["most"].as_u64().unwrap_or(20) as usize)));
            }
            _ => {}
        }
        let c = self.canvas()?;
        let set = |part: &str, values: Value| json!(["set", part, values]);
        match name {
            "rename_canvas" | "duplicate_canvas" => {
                let path = self.with(c, |canvas| Ok(canvas.path.clone()))?;
                let new = app.act(name.trim_end_matches("_canvas"), json!({ "path": path, "name": self.text("name") }).to_string().as_bytes(), "")?;
                if name == "rename_canvas" { (app.tell)(Do::Say(json!({ "renamed": [path, new] }))) }
                Ok(json!({ "canvas": new }))
            }
            "get_canvas" => {
                let comps = self.with(c, |canvas| Ok(canvas.components()))?;
                let short: Vec<Value> = comps.as_array().into_iter().flatten().filter(|o| o["gone"] != true).map(|o| json!({ "id": o["id"], "name": o["name"], "about": o["about"], "props": o["props"], "used": o["used"] })).collect();
                self.with(c, |canvas| {
                    let mut outline = canvas.outline();
                    for page in outline["pages"].as_array_mut().into_iter().flatten() {
                        for f in page["frames"].as_array_mut().into_iter().flatten() {
                            let id = TreeID::try_from(f["id"].as_str().unwrap_or_default())?;
                            f["layers"] = json!(count(&canvas.layers(id)));
                        }
                    }
                    Ok(json!({ "canvas": canvas.name(), "path": canvas.path, "pages": outline["pages"], "rules": canvas.notes("rules", "rule"), "decisions": canvas.notes("decisions", "decision"), "tokens": tokens_css(&canvas.tokens()), "components": short, "open comments": canvas.comments().as_array().map_or(0, |a| a.iter().filter(|c| c["done"].is_null()).count()) }))
                })
            }
            "create_page" => {
                let made = self.edit(c, &[json!(["part", null, "page", { "name": self.must("name")? }])])?;
                Ok(json!({ "page": made[0] }))
            }
            "update_page" => {
                let page = self.page(c)?.to_string();
                let mut things = vec![];
                if self.ask["delete"] == true {
                    if self.with(c, |canvas| Ok(canvas.all(TreeParentId::Root, "page").len()))? < 2 { return Err("The last page stays.".into()) }
                    things.push(json!(["bin", page]));
                } else {
                    let mut v = Map::new();
                    for k in ["name", "color"] { if let Some(t) = self.text(k) { v.insert(k.into(), t.into()); } }
                    if self.text("start").is_some() { v.insert("start".into(), self.frame(c, "start")?.to_string().into()); }
                    things.push(set(&page, v.into()));
                    if let Some(i) = self.ask["place"].as_u64() { things.push(json!(["move", page, null, i])) }
                }
                self.edit(c, &things)?;
                ok("Done.")
            }
            "create_frame" => {
                let page = self.page(c)?;
                let n = |k: &str| self.ask[k].as_f64();
                let (w, h) = (n("w").unwrap_or(1440.0).clamp(1.0, 20000.0), n("h").unwrap_or(900.0).clamp(1.0, 40000.0));
                let (x, y) = match (n("x"), n("y")) { (Some(x), Some(y)) => (x, y), _ => self.room(c, page, w)? };
                let html = self.text("html").map(Self::plain).transpose()?;
                let empty = "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><style>body{margin:0}</style></head><body></body></html>";
                let made = self.edit(c, &[json!(["frame", page.to_string(), { "name": self.must("name")?, "x": x, "y": y, "w": w, "h": h }, html.as_deref().unwrap_or(empty)])])?;
                let id = made[0].clone().unwrap_or_default();
                self.at(c, &id);
                Ok(json!({ "frame": id, "x": x, "y": y, "w": w, "h": h, "next": if html.is_some() { "Look at it with screenshot." } else { "Fill it with write_frame." } }))
            }
            "write_frame" => {
                let frame = self.frame(c, "frame")?;
                let mut drafts = app.drafts.lock().unwrap();
                let draft = drafts.entry((c, frame)).or_default();
                draft.push_str(&Self::plain(self.must("html")?)?);
                let more = self.ask["more"] == true;
                let html = if more { Self::so_far(draft).to_string() } else { std::mem::take(draft) };
                if !more { drafts.remove(&(c, frame)); }
                drop(drafts);
                if !html.trim().is_empty() { self.edit(c, &[json!(["fill", frame.to_string(), html])])?; }
                if more { ok("Go on with the next piece.") } else { ok("Written. Now look at it with screenshot and inspect_frame.") }
            }
            "get_frame" => {
                let frame = self.frame(c, "frame")?;
                let ids = self.ask["ids"] == true;
                self.with(c, |canvas| match self.text("layer") {
                    Some(l) if l.contains('/') => canvas.doc.within(l).map(Value::from).ok_or("no such layer".into()),
                    Some(l) => TreeID::try_from(l).map_err(|_| "no such layer".into()).map(|l| if ids { canvas.doc.outer(l, true) } else { canvas.doc.source(l) }.into()),
                    None => Ok(if ids { canvas.doc.html(frame, true) } else { canvas.doc.source(frame) }.into()),
                }).map(|v| json!(crate::app::shown(v.as_str().unwrap_or_default())))
            }
            "edit_frame" => {
                let frame = self.frame(c, "frame")?;
                let mut html = crate::app::shown(&self.with(c, |canvas| Ok(canvas.doc.source(frame)))?);
                for (i, e) in self.list("edits").iter().enumerate() {
                    let (old, new) = (e["old"].as_str().filter(|o| !o.is_empty()).ok_or("`old` is missing")?, e["new"].as_str().unwrap_or_default());
                    match html.matches(old).count() {
                        0 => return Err(format!("Edit {i}: that text is not there. Nothing was changed. Read the frame again: somebody may have changed it, and attributes and styles are written in one fixed way.").into()),
                        n if n > 1 && e["all"] != true => return Err(format!("Edit {i}: that text is there {n} times. Give more of it, or `all`. Nothing was changed.").into()),
                        _ => html = html.replace(old, new),
                    }
                }
                let html = Self::plain(&html)?;
                self.app.may(c, &[json!(["fill", frame.to_string(), ""])])?;
                let done = self.with(c, |canvas| canvas.rewrite(frame, &html, &self.name))?;
                self.told(c, &done)?;
                ok("Changed. Look at it with screenshot.")
            }
            "update_frame" => {
                let frame = self.frame(c, "frame")?;
                let (id, mut v) = (frame.to_string(), Map::new());
                for k in ["x", "y", "w", "h"] { if let Some(n) = self.ask[k].as_f64() { v.insert(k.into(), if k > "v" && k < "x" || k == "h" { n.clamp(1.0, 40000.0) } else { n }.into()); } }
                if let Some(n) = self.text("name") { v.insert("name".into(), n.into()); }
                if let Some(t) = self.ask["theme"].as_str() { v.insert("theme".into(), if t.is_empty() { Value::Null } else { t.into() }); }
                match self.text("status") {
                    None => {}
                    Some("draft") => _ = v.insert("status".into(), Value::Null),
                    Some(s @ ("review" | "implemented")) => _ = v.insert("status".into(), s.into()),
                    Some(_) => return Err("Only draft, review or implemented. The person approves.".into()),
                }
                for k in ["locked", "hidden", "cover"] { if let Some(b) = self.ask[k].as_bool() { v.insert(k.into(), if b { true.into() } else { Value::Null }); } }
                let mut things = if v.is_empty() { vec![] } else { vec![set(&id, v.into())] };
                if self.text("page").is_some() { things.push(json!(["move", id, self.page(c)?.to_string()])) }
                if let Some(o) = self.text("order") {
                    let page = self.with(c, |canvas| Ok(canvas.stands(frame)?.0.to_string()))?;
                    things.push(if o == "back" { json!(["move", id, page, 0]) } else { json!(["move", id, page]) });
                }
                self.edit(c, &things)?;
                if self.ask["fit"] == true { return Ok(json!({ "height": self.fit(c, frame)? })) }
                ok("Done.")
            }
            "delete_frame" => {
                let frame = self.frame(c, "frame")?;
                self.edit(c, &[json!(["bin", frame.to_string()])])?;
                ok("Thrown away; undo in the app brings it back.")
            }
            "screenshot" => {
                let (frame, only) = match self.text("component") {
                    Some(o) => { let o = self.component(c, o)?; (TreeID::try_from(o["frame"].as_str().ok_or("That component was thrown away.")?)?, o["id"].as_str().map(String::from)) }
                    None => (self.frame(c, "frame")?, self.text("layer").map(String::from)),
                };
                let (w, h) = self.with(c, |canvas| Ok((canvas.doc.number(frame, "w").unwrap_or(100.0), canvas.doc.number(frame, "h").unwrap_or(100.0))))?;
                let clip = match &only {
                    None => json!([0, 0, w, h]),
                    Some(l) => serde_json::from_slice::<Value>(&self.shoot(json!({ "c": c, "frame": frame.to_string(), "look": true, "only": l }))?)?["rect"].clone(),
                };
                if clip.is_null() { return Err("That layer is not to be seen.".into()) }
                let (cw, ch) = (clip[2].as_f64().unwrap_or(w).max(1.0), clip[3].as_f64().unwrap_or(h).max(1.0));
                // More dots than this no agent looks at.
                let scale = self.ask["scale"].as_f64().unwrap_or(1.0).clamp(0.1, 4.0).min(1568.0 / cw.max(ch));
                let png = self.shoot(json!({ "c": c, "frame": frame.to_string(), "only": only, "clip": clip, "scale": scale }))?;
                Ok(json!([{ "type": "image", "data": to_base64(&png), "mimeType": "image/png" }, { "type": "text", "text": format!("{cw} × {ch} points, shown at {scale:.2}") }]))
            }
            "inspect_frame" => {
                let frame = self.frame(c, "frame")?;
                Ok(serde_json::from_slice(&self.shoot(json!({ "c": c, "frame": frame.to_string(), "look": true }))?)?)
            }
            "export" => {
                let (frame, path) = (self.frame(c, "frame")?, PathBuf::from(self.must("path")?));
                let end = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_lowercase();
                if !path.is_absolute() || path.exists() { return Err("Give a whole path to a file that is not there yet.".into()) }
                let bytes = match &*end {
                    "pdf" => self.shoot(json!({ "c": c, "pdf": [frame.to_string()] }))?,
                    "png" => {
                        let only = self.text("layer");
                        let clip = match only { Some(_) => serde_json::from_slice::<Value>(&self.shoot(json!({ "c": c, "frame": frame.to_string(), "look": true, "only": only }))?)?["rect"].clone(), None => Value::Null };
                        self.shoot(json!({ "c": c, "frame": frame.to_string(), "only": only, "clip": clip, "scale": self.ask["scale"].as_f64().unwrap_or(2.0) }))?
                    }
                    "html" => { let part = self.text("layer").map(|l| TreeID::try_from(l).map_err(|_| "no such layer")).transpose()?.unwrap_or(frame); self.with(c, |canvas| Ok(canvas.whole(part).into_bytes()))? }
                    _ => return Err("The name has to end in .png, .pdf or .html.".into()),
                };
                fs::write(&path, bytes)?;
                Ok(json!({ "written": path }))
            }
            "list_versions" => { let part = TreeID::try_from(self.must("part")?).map_err(|_| "no such part")?; self.with(c, |canvas| Ok(canvas.versions(part, 50)?.into())) }
            "restore_version" => {
                let part = TreeID::try_from(self.must("part")?).map_err(|_| "no such part")?;
                self.edit(c, &[json!(["back", part.to_string(), self.must("version")?])])?;
                ok("It is back.")
            }
            "get_tokens" => {
                let all = self.with(c, |canvas| Ok(canvas.tokens()))?;
                Ok(match self.text("as") {
                    Some("css") => json!(self.with(c, |canvas| Ok(canvas.dress()))?),
                    Some("tailwind") => tailwind(&all),
                    _ => all,
                })
            }
            "set_tokens" => {
                let (tokens, themes) = (self.home(c, "tokens")?.to_string(), self.home(c, "themes")?.to_string());
                let have = self.with(c, |canvas| Ok(canvas.tokens()))?;
                let find = |list: &str, name: &Value| have[list].as_array().into_iter().flatten().find(|t| t["name"] == *name).and_then(|t| t["id"].as_str()).map(String::from);
                let mut things = vec![];
                for t in self.list("themes") {
                    match (find("themes", &t["name"]), t["delete"] == true) {
                        (Some(id), true) => things.push(json!(["bin", id])),
                        (Some(id), _) if t["rename"].is_string() => things.push(set(&id, json!({ "name": t["rename"] }))),
                        (None, false) => things.push(json!(["part", themes, "theme", { "name": t["name"] }])),
                        _ => {}
                    }
                }
                for t in self.list("tokens") {
                    let name = t["name"].as_str().filter(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')).ok_or("A token needs a name of letters, digits and dashes.")?;
                    let id = find("tokens", &t["name"]);
                    if t["delete"] == true { if let Some(id) = id { things.push(json!(["bin", id])) } continue }
                    let mut v = Map::new();
                    if let Some(x) = t.get("value") { v.insert("v".into(), match x { Value::String(s) => s.clone().into(), x => x.to_string().into() }); }
                    if let Some(x) = t["about"].as_str() { v.insert("about".into(), x.into()); }
                    for (k, x) in t["themes"].as_object().into_iter().flatten() { v.insert(format!("v:{k}"), x.clone()); }
                    match id {
                        Some(id) => {
                            if let Some(new) = t["rename"].as_str() { let done = self.with(c, |canvas| canvas.rename_token(TreeID::try_from(&*id)?, new, &self.name))?; (app.tell)(Do::Say(json!({ "c": c, "changed": done["changed"] }))) }
                            if !v.is_empty() { things.push(set(&id, v.into())) }
                        }
                        None => {
                            let value = v.get("v").and_then(|v| v.as_str()).unwrap_or_default().to_string();
                            v.insert("name".into(), name.into());
                            v.insert("kind".into(), t["kind"].as_str().unwrap_or(if value.starts_with(['#']) || value.contains("rgb") || value.contains("hsl") || value.contains("oklch") { "color" } else { "space" }).into());
                            things.push(json!(["part", tokens, "token", v]));
                        }
                    }
                }
                self.edit(c, &things)?;
                Ok(json!(tokens_css(&self.with(c, |canvas| Ok(canvas.tokens()))?)))
            }
            "list_components" => self.with(c, |canvas| Ok(canvas.components())),
            "get_component" => {
                let mut o = self.component(c, self.must("component")?)?;
                let id = TreeID::try_from(o["id"].as_str().unwrap_or_default())?;
                o["html"] = self.with(c, |canvas| Ok(crate::app::shown(&canvas.doc.outer(id, true))))?.into();
                Ok(o)
            }
            "create_component" => {
                let mut out = vec![];
                for o in self.list("components") {
                    let name = o["name"].as_str().ok_or("A component needs a name.")?;
                    let mut v = json!({ "@data-o-component": name });
                    for (k, to) in [("about", "@data-o-about"), ("code", "@data-o-code")] { if let Some(t) = o[k].as_str() { v[to] = t.into() } }
                    if o["props"].is_array() { v["@data-o-props"] = o["props"].to_string().into() }
                    let id = match (o["layer"].as_str(), o["html"].as_str()) {
                        (Some(l), _) => { self.edit(c, &[set(l, v)])?; l.to_string() }
                        (_, Some(html)) => {
                            let shelf = self.shelf(c)?;
                            let made = self.edit(c, &[json!(["add", format!("{shelf}#body"), null, Self::plain(html)?]), set("=0", v)])?;
                            made[0].clone().unwrap_or_default()
                        }
                        _ => return Err("Give a layer or html.".into()),
                    };
                    out.push(json!({ "component": id, "name": name }));
                }
                if let Ok(shelf) = self.shelf(c) { let _ = self.fit(c, TreeID::try_from(&*shelf)?); }
                Ok(out.into())
            }
            "update_component" => {
                let o = self.component(c, self.must("component")?)?;
                let id = o["id"].as_str().unwrap_or_default();
                if self.ask["delete"] == true { self.edit(c, &[json!(["bin", id])])?; return ok("Thrown away. Its copies stay as they are.") }
                if self.ask["restore"] == true { let shelf = self.shelf(c)?; self.edit(c, &[json!(["home", id, format!("{shelf}#body")])])?; return ok("It is back.") }
                let mut v = Map::new();
                for (k, to) in [("name", "@data-o-component"), ("about", "@data-o-about"), ("code", "@data-o-code")] { if let Some(t) = self.text(k) { v.insert(to.into(), t.into()); } }
                if self.ask["props"].is_array() { v.insert("@data-o-props".into(), self.ask["props"].to_string().into()); }
                let mut things = vec![];
                if let Some(html) = self.text("html") {
                    // What makes it a component stands on the element itself, and new HTML may not have it.
                    things.push(json!(["become", id, Self::plain(html)?]));
                    for (k, at) in [("name", "@data-o-component"), ("about", "@data-o-about"), ("code", "@data-o-code")] { if let Some(t) = o[k].as_str() { v.entry(at).or_insert(t.into()); } }
                    if o["props"].as_array().is_some_and(|p| !p.is_empty()) { v.entry("@data-o-props").or_insert(o["props"].to_string().into()); }
                }
                things.push(set(id, v.into()));
                self.edit(c, &things)?;
                Ok(json!(format!("Changed; {} copies follow.", o["used"])))
            }
            "insert_copy" => {
                let (o, frame) = (self.component(c, self.must("component")?)?, self.frame(c, "frame")?);
                let parent = self.text("parent").map(String::from).unwrap_or(format!("{frame}#body"));
                let mut v = Map::new();
                self.look(&mut v);
                let made = self.edit(c, &[json!(["part", parent, "#use", { "of": o["id"] }]), set("=0", v.into()), json!(["move", "=0", parent, self.ask["place"]])])?;
                Ok(json!({ "copy": made[0] }))
            }
            "update_copy" => {
                let copy = self.must("copy")?;
                if self.ask["detach"] == true { let made = self.edit(c, &[json!(["detach", copy])])?; return Ok(json!({ "layer": made[0] })) }
                let mut things = if self.ask["reset"] == true { vec![json!(["forget", copy, "o:"])] } else { vec![] };
                let mut v = Map::new();
                self.look(&mut v);
                if !v.is_empty() { things.push(set(copy, v.into())) }
                for p in self.list("parts") {
                    let id = format!("{copy}/{}", p["id"].as_str().ok_or("A part needs its id; see get_component.")?);
                    if let Some(t) = p["text"].as_str() { things.push(json!(["fill", id, t.replace('&', "&amp;").replace('<', "&lt;")])) }
                    if let Some(css) = p["css"].as_object() { things.push(set(&id, css.iter().map(|(k, x)| (format!("${k}"), x.clone())).collect::<Map<_, _>>().into())) }
                }
                self.edit(c, &things)?;
                ok("Changed.")
            }
            "import_components" => {
                let from = self.open(self.must("from")?)?;
                let names: Vec<&str> = self.list("components").iter().filter_map(|n| n.as_str()).collect();
                let out = app.import(from, c, &|n| names.is_empty() || names.iter().any(|x| x.eq_ignore_ascii_case(n)), self.ask["style"] == true, &self.name)?;
                (app.tell)(Do::Say(json!({ "c": c, "changed": out["changed"] })));
                Ok(out["names"].clone())
            }
            "get_rules" => self.with(c, |canvas| Ok(canvas.notes("rules", "rule"))),
            "set_rules" => {
                let (name, text) = (self.must("name")?, self.must("text")?);
                let (home, all) = (self.home(c, "rules")?.to_string(), self.with(c, |canvas| Ok(canvas.notes("rules", "rule")))?);
                let old = all.as_array().into_iter().flatten().find(|r| r["name"] == name).and_then(|r| r["id"].as_str());
                self.edit(c, &[match (old, text.is_empty()) {
                    (Some(id), true) => json!(["bin", id]),
                    (Some(id), _) => set(id, json!({ "text": text })),
                    _ => json!(["part", home, "rule", { "name": name, "text": text }]),
                }])?;
                ok("Written.")
            }
            "save_decision" => {
                let home = self.home(c, "decisions")?.to_string();
                self.edit(c, &[json!(["part", home, "decision", { "text": self.must("text")?, "by": self.name, "when": now() }])])?;
                ok("Kept.")
            }
            "get_prototype" => self.with(c, |canvas| Ok(json!({ "links": canvas.links(), "pages": canvas.outline()["pages"].as_array().into_iter().flatten().map(|p| json!({ "page": p["name"], "start": p["start"] })).collect::<Vec<_>>() }))),
            "link" => {
                let part = self.must("part")?;
                let to = if self.with(c, |canvas| Ok(TreeID::try_from(part).is_ok_and(|p| canvas.frame_of(p) == Some(p))))? { format!("{part}#body") } else { part.to_string() };
                let actions = self.list("actions");
                self.edit(c, &[set(&to, json!({ "@data-o-go": if actions.is_empty() { Value::Null } else { json!(actions).to_string().into() } }))])?;
                ok("Linked.")
            }
            "upload_asset" => {
                let (kind, bytes) = if let Some(p) = self.text("path") { (kind_of(p), fs::read(p)?) }
                    else if let Some(u) = self.text("url") { (kind_of(u), crate::fonts::fetch(u)?) }
                    else { (self.text("kind").unwrap_or("image/png"), crate::canvas::base64(self.must("data")?.trim()).ok_or("That is not base64.")?) };
                if bytes.len() > 50 << 20 { return Err("50 MB at most.".into()) }
                let kind = seen(&bytes).unwrap_or(kind);
                if !kind.starts_with("image/") && !kind.starts_with("video/") { return Err("That is no picture.".into()) }
                let name = self.with(c, |canvas| Ok(canvas.log.keep(kind, &bytes)?))?;
                Ok(json!({ "src": format!("/asset/{name}"), "kind": kind, "bytes": bytes.len() }))
            }
            "upload_font" => {
                let list = match (self.text("google"), self.text("url")) {
                    (Some(g), _) => app.act("google-font", json!({ "c": c, "name": g, "axes": "ital,wght@0,400;0,700;1,400" }).to_string().as_bytes(), "").or_else(|_| app.act("google-font", json!({ "c": c, "name": g, "axes": "wght@400;700" }).to_string().as_bytes(), ""))?,
                    (_, Some(u)) => { let b = crate::fonts::fetch(u)?; json!([self.with(c, |canvas| crate::fonts::take(canvas, u.rsplit('/').next().unwrap_or(u), &b))?]) }
                    _ => { let p = Path::new(self.must("path")?); let b = fs::read(p)?; json!([self.with(c, |canvas| crate::fonts::take(canvas, &p.file_name().unwrap_or_default().to_string_lossy(), &b))?]) }
                };
                let home = self.home(c, "fonts")?.to_string();
                let things: Vec<Value> = list.as_array().into_iter().flatten().map(|f| json!(["part", home, "font", f])).collect();
                self.edit(c, &things)?;
                Ok(json!({ "font-family": list[0]["name"], "weights": list.as_array().into_iter().flatten().map(|f| f["weight"].clone()).collect::<Vec<_>>() }))
            }
            "get_comments" => {
                let mut all = self.with(c, |canvas| Ok(canvas.comments()))?;
                if self.ask["done"] != true { all.as_array_mut().map(|a| a.retain(|c| c["done"].is_null())); }
                Ok(all)
            }
            "answer_comment" => {
                let id = self.must("comment")?;
                let mut things = vec![];
                if let Some(t) = self.text("text") { things.push(json!(["part", id, "answer", { "text": t, "by": self.name, "when": now() }])) }
                if let Some(d) = self.ask["done"].as_bool() { things.push(set(id, json!({ "done": if d { json!(true) } else { Value::Null } }))) }
                self.edit(c, &things)?;
                ok("Done.")
            }
            _ => Err(format!("There is no tool “{name}”.").into()),
        }
    }
    /// Settings and CSS of a copy, as the canvas keeps them.
    fn look(&self, v: &mut Map<String, Value>) {
        for (k, x) in self.ask["props"].as_object().into_iter().flatten() { v.insert(format!("p:{k}"), match x { Value::String(s) => s.clone().into(), Value::Null => Value::Null, x => x.to_string().into() }); }
        for (k, x) in self.ask["css"].as_object().into_iter().flatten() { v.insert(format!("${k}"), x.clone()); }
    }
    fn shelf(&self, c: usize) -> Res<String> {
        self.with(c, |canvas| canvas.shelf())
    }
}

fn count(layers: &Value) -> usize {
    layers.as_array().into_iter().flatten().map(|l| 1 + count(&l["kids"])).sum()
}
fn tokens_css(all: &Value) -> Value {
    let list = |k: &str| all[k].as_array().cloned().unwrap_or_default();
    let values: Map<String, Value> = list("tokens").iter().filter_map(|t| Some((format!("--{}", t["name"].as_str()?), t["v"].clone()))).collect();
    json!({ "values": values, "themes": list("themes").iter().map(|t| t["name"].clone()).collect::<Vec<_>>(), "fonts": list("fonts").iter().map(|t| t["name"].clone()).filter_map(|n| n.as_str().map(String::from)).collect::<std::collections::BTreeSet<_>>() })
}
fn tailwind(all: &Value) -> Value {
    let group = |k: &str| match k { "color" => "colors", "radius" => "borderRadius", "space" => "spacing", "size" => "fontSize", "font" => "fontFamily", "weight" => "fontWeight", "line" => "lineHeight", "letter" => "letterSpacing", "opacity" => "opacity", "breakpoint" => "screens", _ => "maxWidth" };
    let mut out = Map::new();
    for t in all["tokens"].as_array().into_iter().flatten() {
        let name = t["name"].as_str().unwrap_or_default();
        out.entry(group(t["kind"].as_str().unwrap_or_default())).or_insert(json!({}))[name] = format!("var(--{name})").into();
    }
    json!({ "theme": { "extend": out } })
}
fn kind_of(name: &str) -> &'static str {
    let name = name.split('?').next().unwrap_or(name).to_lowercase();
    match name.rsplit('.').next().unwrap_or_default() { "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "gif" => "image/gif", "webp" => "image/webp", "avif" => "image/avif", "svg" => "image/svg+xml", "mp4" => "video/mp4", _ => "application/octet-stream" }
}
/// What the bytes say they are.
fn seen(b: &[u8]) -> Option<&'static str> {
    Some(match b {
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [0xFF, 0xD8, 0xFF, ..] => "image/jpeg",
        [b'G', b'I', b'F', ..] => "image/gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        [_, _, _, _, b'f', b't', b'y', b'p', b'a', b'v', b'i', b'f', ..] => "image/avif",
        _ => return None,
    })
}
/// Icons whose name has these words; what fits best comes first.
pub fn icons(words: &[String], most: usize) -> Vec<Value> {
    static ALL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    let all = ALL.get_or_init(|| miniz_oxide::inflate::decompress_to_vec_zlib(ICONS).ok().and_then(|b| String::from_utf8(b).ok()).unwrap_or_default());
    let mut out: Vec<(usize, &str, &str)> = all.lines().filter_map(|l| l.split_once('\t')).filter_map(|(name, inner)| {
        let hits = words.iter().filter(|w| name.contains(&**w)).count();
        (hits > 0 || words.is_empty()).then(|| ((words.len() - hits) * 1000 + words.iter().map(|w| if name == w { 0 } else if name.split('-').any(|p| p == w) { 10 } else { 50 }).sum::<usize>() + name.len(), name, inner))
    }).collect();
    out.sort();
    out.into_iter().take(most.clamp(1, 3000)).map(|(_, name, inner)| json!({ "name": name, "svg": format!("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\">{inner}</svg>") })).collect()
}
