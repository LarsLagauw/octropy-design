//! One open canvas: its file and its tree together, what can be done to it, and what of the screen changes by that.
use crate::{
    doc::{Doc, parse, piece},
    log::*,
};
use loro::{event::Diff, *};
use serde_json::{Map, Value, json};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    error::Error,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

/// What Loro says has changed: a value of a part, or which parts stand in it.
#[derive(Default)]
struct Touched {
    keys: BTreeSet<(TreeID, String)>,
    kids: HashSet<TreeID>,
    /// New, and moved: the screen may not have those yet.
    fresh: HashSet<TreeID>,
    moved: HashSet<TreeID>,
    /// Something at the top came, went or moved: a page.
    top: bool,
}

pub struct Canvas {
    pub path: PathBuf,
    pub log: Log,
    pub doc: Doc,
    undo: UndoManager,
    /// After a step that failed: how many steps can be done again, before that one comes.
    redos: Option<usize>,
    one_step: bool,
    /// What of the tree is in the file already.
    saved: VersionVector,
    touched: Arc<Mutex<Touched>>,
    scripted: HashMap<TreeID, bool>,
    /// The name of who sits here: it stands with every change.
    me: Arc<Mutex<String>>,
    _watch: [Subscription; 2],
}

pub type Res<T> = Result<T, Box<dyn Error>>;

impl Canvas {
    /// A file with what somebody else sent: the whole canvas so far.
    pub fn make(path: &Path, bytes: &[u8]) -> Res<Canvas> {
        LoroDoc::new().import(bytes)?;
        Log::open(path)?.0.add(CHANGES, &[bytes])?;
        Canvas::open(path)
    }
    pub fn open(path: &Path) -> Res<Canvas> {
        let (mut log, parts, _) = Log::open(path)?;
        let doc = Doc::open(&parts)?;
        // Many small pieces open slowly. Now and then they become one, with everything that ever happened still in it.
        if parts.len() > 400 {
            log.renew(path, &doc.doc.export(ExportMode::Snapshot)?)?;
        }
        // Who did what and when, for looking back. What one person does within a minute is one change.
        doc.doc.set_record_timestamp(true);
        doc.doc.set_change_merge_interval(60);
        let touched = Arc::new(Mutex::new(Touched::default()));
        let seen = touched.clone();
        let watch = doc.doc.subscribe_root(Arc::new(move |event| {
            let mut t = seen.lock().unwrap();
            for e in event.events {
                // The table of a part has the part's own id; text stands one deeper.
                let part = |c: &ContainerID| match c {
                    ContainerID::Normal { peer, counter, container_type: ContainerType::Map } => Some(TreeID { peer: *peer, counter: *counter }),
                    _ => None,
                };
                match e.diff {
                    Diff::Map(m) => if let Some(id) = part(e.target) { t.keys.extend(m.updated.keys().map(|k| (id, k.to_string()))) },
                    Diff::Tree(tree) => for d in &tree.diff {
                        let mut kids = |p: &TreeParentId| match p {
                            TreeParentId::Node(p) => _ = t.kids.insert(*p),
                            _ => t.top = true,
                        };
                        match &d.action {
                            TreeExternalDiff::Create { parent, .. } => kids(parent),
                            TreeExternalDiff::Move { parent, old_parent, .. } => { kids(parent); kids(old_parent); t.moved.insert(d.target); continue }
                            TreeExternalDiff::Delete { old_parent, .. } => { kids(old_parent); continue }
                        }
                        t.fresh.insert(d.target);
                    },
                    Diff::Text(_) => if let Some(id) = e.path.iter().rev().find_map(|(c, _)| part(c)) { t.keys.insert((id, "t".into())); },
                    _ => {}
                }
            }
        }));
        if doc.tree.roots().is_empty() {
            doc.part(TreeParentId::Root, "page").1.insert("name", "Page 1")?;
            doc.part(TreeParentId::Root, "bin");
        }
        doc.doc.commit();
        // Undo is about what this person did: agents and people elsewhere have their own.
        let mut undo = UndoManager::new(&doc.doc);
        undo.set_max_undo_steps(1000);
        undo.set_merge_interval(0);
        undo.add_exclude_origin_prefix("agent");
        // What nobody put a name to, such as undoing, is by who sits here.
        let me = Arc::new(Mutex::new(crate::app::user()));
        let who = me.clone();
        let sign = doc.doc.subscribe_pre_commit(Box::new(move |c| {
            if c.change_meta.message().is_empty() { c.modifier.set_message(&who.lock().unwrap()); }
            true
        }));
        let mut canvas = Canvas { path: path.into(), saved: VersionVector::default(), log, doc, undo, redos: None, one_step: false, touched, scripted: HashMap::new(), me, _watch: [watch, sign] };
        if parts.is_empty() {
            canvas.save()?;
        }
        canvas.saved = canvas.doc.doc.oplog_vv();
        *canvas.touched.lock().unwrap() = Touched::default();
        Ok(canvas)
    }

    /// The name that stands with what is done here.
    pub fn call_me(&self, name: &str) {
        *self.me.lock().unwrap() = name.into();
    }
    pub fn my_name(&self) -> String {
        self.me.lock().unwrap().clone()
    }
    pub fn name(&self) -> String {
        self.path.file_stem().unwrap_or_default().to_string_lossy().into()
    }

    /// The name it has among the people who share it, whatever the file is called.
    pub fn id(&self) -> Option<String> {
        self.told("id")
    }
    /// Something about the canvas itself.
    fn told(&self, key: &str) -> Option<String> {
        self.all(TreeParentId::Root, "settings").iter().find_map(|s| self.doc.get(*s, key))
    }
    pub fn set_id(&mut self, id: &str) -> Res<()> {
        self.setting("id", Some(id))
    }
    pub fn allow(&mut self, online: bool) -> Res<()> {
        self.setting("online", online.then_some("yes"))
    }
    /// No step to undo.
    pub fn setting(&mut self, key: &str, value: Option<&str>) -> Res<()> {
        let home = self.home("settings")?;
        let m = self.doc.tree.get_meta(home)?;
        match value {
            Some(v) => m.insert(key, v)?,
            None => m.delete(key)?,
        }
        self.doc.doc.set_next_commit_origin("agent itself");
        self.save()
    }

    /// Adds what changed to the file. From here on it survives the app; `Log::sync` makes that also the computer.
    pub fn save(&mut self) -> Res<()> {
        self.doc.doc.commit();
        let now = self.doc.doc.oplog_vv();
        if now != self.saved {
            let changes = self.doc.doc.export(ExportMode::updates(&self.saved))?;
            self.log.add(CHANGES, &[&changes])?;
            self.saved = now;
        }
        Ok(())
    }

    /* ---- looking ---- */

    fn is(&self, id: TreeID, kind: &str) -> bool {
        self.doc.get(id, "k").as_deref() == Some(kind)
    }
    /// The parts of this kind right under a part, or at the top.
    pub fn all(&self, parent: impl Into<TreeParentId>, kind: &str) -> Vec<TreeID> {
        self.doc.tree.children(parent.into()).unwrap_or_default().into_iter().filter(|c| self.is(*c, kind)).collect()
    }
    /// A part at the top that there is one of; made when it is not there yet.
    pub fn top(&self, kind: &str) -> TreeID {
        self.all(TreeParentId::Root, kind).first().copied().unwrap_or_else(|| self.doc.part(TreeParentId::Root, kind).0)
    }
    /// The same, and it is no step to undo.
    pub fn home(&mut self, kind: &str) -> Res<TreeID> {
        self.doc.doc.commit();
        let id = self.top(kind);
        self.doc.doc.set_next_commit_origin("agent itself");
        self.save()?;
        Ok(id)
    }
    /// The nearest part above (or this one) that is so.
    pub fn above(&self, id: TreeID, so: impl Fn(TreeID) -> bool) -> Option<TreeID> {
        let mut at = Some(id);
        while let Some(id) = at {
            if so(id) {
                return Some(id);
            }
            at = match self.doc.tree.parent(id) {
                Some(TreeParentId::Node(p)) => Some(p),
                _ => None,
            };
        }
        None
    }
    /// The body of a frame's page.
    pub fn body(&self, frame: TreeID) -> Option<TreeID> {
        self.all(*self.all(frame, "html").first()?, "body").first().copied()
    }
    pub fn frame_of(&self, id: TreeID) -> Option<TreeID> {
        self.above(id, |p| self.is(p, "frame"))
    }
    fn plain(&self, id: TreeID, skip: &[&str]) -> Map<String, Value> {
        let mut out = Map::new();
        if let Ok(m) = self.doc.tree.get_meta(id) {
            m.for_each(|k, v| if let ValueOrContainer::Value(v) = v && !skip.contains(&k) { out.insert(k.into(), serde_json::to_value(v).unwrap_or_default()); });
        }
        out.insert("id".into(), id.to_string().into());
        out
    }

    /// The pages and frames, without what is in the frames.
    pub fn outline(&mut self) -> Value {
        let mut pages = vec![];
        for p in self.all(TreeParentId::Root, "page") {
            let mut page = self.plain(p, &["k"]);
            let frames: Vec<Value> = self.all(p, "frame").into_iter().map(|f| {
                let mut frame = self.plain(f, &["k"]);
                let doc = &self.doc;
                let scripted = *self.scripted.entry(f).or_insert_with(|| doc.any(f, &mut |id| doc.get(id, "k").as_deref() == Some("script")));
                frame.insert("scripted".into(), scripted.into());
                frame.into()
            }).collect();
            page.insert("frames".into(), frames.into());
            pages.push(Value::from(page));
        }
        let own = |key: &str| self.told(key).and_then(|t| serde_json::from_str::<Value>(&t).ok()).unwrap_or(json!([]));
        json!({ "name": self.name(), "pages": pages, "undo": self.undo.can_undo(), "redo": self.can_redo(), "statuses": own("statuses"), "approvers": own("approvers") })
    }
    /// The layers of a frame, as the list beside the canvas shows them.
    pub fn layers(&self, frame: TreeID) -> Value {
        fn walk(c: &Canvas, id: TreeID, path: &str, deep: u8) -> Vec<Value> {
            let mut out = vec![];
            for kid in c.doc.tree.children(id).unwrap_or_default() {
                let get = |key: &str| c.doc.get(kid, key);
                let kind = get("k").unwrap_or_default();
                if kind.starts_with('#') && kind != "#use" || matches!(&*kind, "head" | "style" | "script" | "br" | "defs") {
                    continue;
                }
                if matches!(&*kind, "html" | "body") {
                    out.extend(walk(c, kid, path, deep));
                    continue;
                }
                let words = |id: TreeID| -> String {
                    let all = c.doc.tree.children(id).unwrap_or_default();
                    all.iter().filter(|t| c.is(**t, "#text")).filter_map(|t| c.doc.get(*t, "t")).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect()
                };
                let main = get("of").and_then(|m| TreeID::try_from(&*m).ok());
                let name = get("@data-o-name").or_else(|| get("@data-o-component")).or_else(|| c.doc.get(main?, "@data-o-component"));
                let kids = match main {
                    _ if kind == "svg" || deep > 8 => vec![],
                    Some(main) => walk(c, main, &format!("{path}{kid}/"), deep + 1),
                    None => walk(c, kid, path, deep),
                };
                let mut one = json!({ "id": format!("{path}{kid}"), "tag": if main.is_some() { "copy" } else { &*kind }, "kids": kids });
                let mut put = |key: &str, v: Option<String>| if let Some(v) = v.filter(|v| !v.is_empty()) { one[key] = v.into() };
                put("name", name);
                put("text", Some(words(kid)));
                put("class", get("@class").or_else(|| get("@id")));
                for mark in ["hidden", "locked", "component", "group"] {
                    put(mark, get(&format!("@data-o-{mark}")).map(|v| if v.is_empty() { "1".into() } else { v }));
                }
                out.push(one);
            }
            out
        }
        walk(self, frame, "", 0).into()
    }

    /// The components: every element that says it is one, also those thrown away as long as a copy uses them.
    pub fn components(&self) -> Value {
        let (doc, bin) = (&self.doc, self.all(TreeParentId::Root, "bin").first().copied());
        let nodes = doc.tree.nodes();
        let uses: Vec<String> = nodes.iter().filter(|n| self.is(**n, "#use") && self.frame_of(**n).is_some()).filter_map(|n| doc.get(*n, "of")).collect();
        let mut all: Vec<Value> = nodes.into_iter().filter_map(|n| {
            let name = doc.get(n, "@data-o-component")?;
            let used = uses.iter().filter(|u| **u == n.to_string()).count();
            let gone = self.above(n, |p| Some(p) == bin).is_some();
            if gone && used == 0 {
                return None;
            }
            let frame = self.frame_of(n).filter(|_| !gone);
            let page = frame.and_then(|f| self.stands(f).ok()).map(|(p, _)| p.to_string());
            let (mut slots, mut parts) = (vec![], vec![]);
            doc.any(n, &mut |id| {
                if let Some(slot) = doc.get(id, "@data-o-slot") {
                    slots.push(json!({ "id": id.to_string(), "name": slot, "suggest": doc.get(id, "@data-o-suggest") }));
                }
                if let Some(bind) = doc.get(id, "@data-o-bind") {
                    parts.push(json!({ "id": id.to_string(), "bind": bind }));
                }
                false
            });
            let props: Value = serde_json::from_str(&doc.get(n, "@data-o-props").unwrap_or_default()).unwrap_or(json!([]));
            Some(json!({ "id": n.to_string(), "name": name, "about": doc.get(n, "@data-o-about"), "code": doc.get(n, "@data-o-code"), "from": doc.get(n, "@data-o-from"), "used": used, "gone": gone,
                "frame": frame.map(|f| f.to_string()), "page": page, "props": props, "slots": slots, "binds": parts }))
        }).collect();
        all.sort_by_key(|c| c["name"].as_str().unwrap_or_default().to_lowercase());
        all.into()
    }
    /// One copy of a component: whose copy it is, its settings, and what it changed by itself.
    pub fn copy_of(&self, copy: TreeID) -> Value {
        let mut out = self.plain(copy, &["k"]);
        out.retain(|k, _| k == "of" || k == "id" || k.starts_with("p:") || k.starts_with("o:"));
        let filled: Vec<Value> = self.doc.tree.children(copy).unwrap_or_default().into_iter().map(|c| json!({ "id": c.to_string(), "slot": self.doc.get(c, "@slot"), "of": self.doc.get(c, "of") })).collect();
        out.insert("filled".into(), filled.into());
        out.into()
    }
    /// The tokens and themes.
    pub fn tokens(&self) -> Value {
        let list = |top: &str, kind: &str| -> Vec<Value> { self.all(TreeParentId::Root, top).into_iter().flat_map(|p| self.all(p, kind)).map(|t| self.plain(t, &["k"]).into()).collect() };
        json!({ "tokens": list("tokens", "token"), "themes": list("themes", "theme"), "fonts": list("fonts", "font") })
    }
    /// A new name for a token goes everywhere the old one was used.
    pub fn rename_token(&mut self, token: TreeID, name: &str, who: &str) -> Res<Value> {
        let old = self.doc.get(token, "name").ok_or("no such token")?;
        if self.all(TreeParentId::Root, "tokens").into_iter().flat_map(|p| self.all(p, "token")).any(|t| t != token && self.doc.get(t, "name").as_deref() == Some(name)) {
            return Err(format!("There is a token “{name}” already.").into());
        }
        let (from, to) = (format!("var(--{old})"), format!("var(--{name})"));
        let mut things = vec![json!(["set", token.to_string(), { "name": name }])];
        for n in self.doc.tree.nodes() {
            let mut new = Map::new();
            self.doc.tree.get_meta(n)?.for_each(|k, v| match v {
                ValueOrContainer::Value(LoroValue::List(l)) if k.starts_with('$') => {
                    if let Some(v) = l.get(1).and_then(|v| v.as_string()).filter(|v| v.contains(&from)) {
                        new.insert(k.into(), v.replace(&from, &to).into());
                    }
                }
                ValueOrContainer::Value(LoroValue::String(v)) if v.contains(&from) && k != "name" => _ = new.insert(k.into(), v.replace(&from, &to).into()),
                _ => {}
            });
            if !new.is_empty() {
                things.push(json!(["set", n.to_string(), new]));
            }
        }
        self.edit(&things, who)
    }

    /// Where these words stand on all pages: in texts, in names of layers and in names of frames.
    pub fn find(&self, words: &str, kind: &str, case: bool, whole: bool) -> Value {
        let doc = &self.doc;
        let low = |s: &str| -> Vec<char> { s.chars().map(|c| if case { c } else { c.to_lowercase().next().unwrap_or(c) }).collect() };
        let wanted = low(words);
        let hits = |text: &str| -> Vec<usize> {
            let text = low(text);
            let edge = |i: Option<usize>| i.and_then(|i| text.get(i)).is_none_or(|c| !c.is_alphanumeric());
            let (mut out, mut i) = (vec![], 0);
            while !wanted.is_empty() && i + wanted.len() <= text.len() {
                if text[i..i + wanted.len()] == wanted && (!whole || edge(i.checked_sub(1)) && edge(Some(i + wanted.len()))) {
                    out.push(i);
                    i += wanted.len();
                } else {
                    i += 1;
                }
            }
            out
        };
        fn walk(c: &Canvas, id: TreeID, locked: bool, see: &mut dyn FnMut(TreeID, &str, &str, bool)) {
            let get = |k: &str| c.doc.get(id, k);
            let kind = get("k").unwrap_or_default();
            if matches!(&*kind, "head" | "style" | "script") {
                return;
            }
            let locked = locked || get("@data-o-locked").is_some() || c.doc.tree.get_meta(id).is_ok_and(|m| kind == "frame" && m.get("locked").is_some());
            match &*kind {
                "#text" => see(id, "text", &get("t").unwrap_or_default(), locked),
                "frame" => see(id, "frame", &get("name").unwrap_or_default(), locked),
                _ => if let Some(name) = get("@data-o-name") { see(id, "layer", &name, locked) },
            }
            c.doc.tree.children(id).unwrap_or_default().into_iter().for_each(|k| walk(c, k, locked, see));
        }
        let mut out = vec![];
        for page in self.all(TreeParentId::Root, "page") {
            for frame in self.all(page, "frame") {
                walk(self, frame, false, &mut |id, what, text, locked| {
                    if kind != "all" && kind != what {
                        return;
                    }
                    // Words are selected in the layer that holds them.
                    let part = if what == "text" { doc.tree.parent(id).and_then(|p| match p { TreeParentId::Node(p) => Some(p), _ => None }).unwrap_or(id) } else { id };
                    out.extend(hits(text).into_iter().map(|at| json!({ "page": page.to_string(), "frame": frame.to_string(), "id": id.to_string(), "part": part.to_string(), "kind": what, "text": text, "at": at, "len": wanted.len(), "locked": locked })));
                });
            }
        }
        out.truncate(2000);
        out.into()
    }

    /// What leads where in the prototype: every part with a link, by frame.
    pub fn links(&self) -> Value {
        let mut out = vec![];
        for page in self.all(TreeParentId::Root, "page") {
            for frame in self.all(page, "frame") {
                self.doc.any(frame, &mut |id| {
                    if let Some(list) = self.doc.get(id, "@data-o-go").and_then(|g| serde_json::from_str::<Value>(&g).ok()) {
                        out.push(json!({ "page": page.to_string(), "frame": frame.to_string(), "id": id.to_string(), "body": self.is(id, "body"), "list": list }));
                    }
                    false
                });
            }
        }
        out.into()
    }

    /// The last versions of a frame or component: when, by whom, and a name to ask for it with.
    pub fn versions(&self, part: TreeID, most: usize) -> Res<Vec<Value>> {
        // What was thrown away since belonged where it stood.
        let was = |i: TreeID| self.doc.get(i, "was").and_then(|w| TreeID::try_from(w.split(' ').next()?).ok());
        let inside = |one: TreeID| {
            self.above(one, |p| p == part).is_some() || self.above(one, |p| self.is(p, "bin")).is_some() && self.above(one, |p| was(p).is_some_and(|w| self.above(w, |q| q == part).is_some())).is_some()
        };
        let mine = self.history()?.into_iter().filter(|c| self.touched_by(c).any(inside)).take(most);
        Ok(mine.map(|c| json!({ "v": ID::new(c.id.peer, c.id.counter + c.len as i32 - 1).to_string(), "when": c.timestamp, "who": c.message.as_deref().unwrap_or_default() })).collect())
    }
    fn old(&self, part: TreeID, version: &str) -> Res<Doc> {
        let end = ID::try_from(version).map_err(|_| "no such version")?;
        let old = self.doc.doc.fork_at(&Frontiers::from(end))?;
        let doc = Doc { tree: old.get_tree("tree"), doc: old };
        if !doc.tree.contains(part) || doc.get(part, "k").is_none() {
            return Err("It was not there yet.".into());
        }
        Ok(doc)
    }
    /// A frame as it was then, or a part of one: its HTML, width and height.
    pub fn back_then(&self, part: TreeID, version: &str) -> Res<(String, Value)> {
        let doc = self.old(part, version)?;
        let size = json!({ "w": doc.number(part, "w"), "h": doc.number(part, "h"), "name": doc.get(part, "name"), "text": doc.get(part, "text") });
        Ok((if self.is(part, "frame") { doc.html(part, false) } else { doc.outer(part, false) }, size))
    }

    /// Rules or decisions: the short texts agents read first.
    pub fn notes(&self, top: &str, kind: &str) -> Value {
        self.all(TreeParentId::Root, top).into_iter().flat_map(|p| self.all(p, kind)).map(|n| Value::from(self.plain(n, &["k"]))).collect::<Vec<_>>().into()
    }
    /// The frame for components that stand in no design; made beside everything else when it is not there yet.
    pub fn shelf(&mut self) -> Res<String> {
        let pages = self.all(TreeParentId::Root, "page");
        if let Some(f) = pages.iter().flat_map(|p| self.all(*p, "frame")).find(|f| self.doc.get(*f, "name").as_deref() == Some("Components")) {
            return Ok(f.to_string());
        }
        let page = *pages.first().ok_or("no page")?;
        let n = |f: &TreeID, k: &str| self.doc.number(*f, k).unwrap_or(0.0);
        let all = self.all(page, "frame");
        let x = all.iter().map(|f| n(f, "x") + n(f, "w")).fold(f64::MIN, f64::max);
        let y = all.iter().map(|f| n(f, "y")).fold(f64::MAX, f64::min);
        let (x, y) = if all.is_empty() { (0.0, 0.0) } else { (x + 80.0, y) };
        let html = "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><style>body{margin:0;padding:40px;display:flex;flex-direction:column;align-items:flex-start;gap:32px;font-family:Inter,sans-serif}</style></head><body></body></html>";
        let made = self.edit(&[json!(["frame", page.to_string(), { "name": "Components", "x": x, "y": y, "w": 1000, "h": 900 }, html])], "me")?;
        // Said again with the next change.
        self.touched.lock().unwrap().top = true;
        Ok(made["made"][0].as_str().unwrap_or_default().into())
    }
    /// What happened in this canvas lately: when, by whom, and in which frames.
    pub fn changes(&self, most: usize) -> Res<Vec<Value>> {
        let mut out = vec![];
        for c in self.history()? {
            let frames: BTreeSet<String> = self.touched_by(&c).filter_map(|p| self.frame_of(p)).filter_map(|f| Some(format!("{f} {}", self.doc.get(f, "name")?))).collect();
            if !frames.is_empty() {
                out.push(json!({ "when": c.timestamp, "who": c.message.as_deref().unwrap_or_default(), "frames": frames.iter().filter_map(|f| f.split_once(' ')).map(|(id, name)| json!({ "id": id, "name": name })).collect::<Vec<_>>() }));
            }
            if out.len() >= most { break }
        }
        Ok(out)
    }
    /// Every change there ever was, the newest first.
    fn history(&self) -> Res<Vec<ChangeMeta>> {
        let mut out = vec![];
        self.doc.doc.travel_change_ancestors(&self.doc.doc.oplog_frontiers().iter().collect::<Vec<_>>(), &mut |c| {
            out.push(c);
            std::ops::ControlFlow::Continue(())
        }).map_err(|e| format!("{e:?}"))?;
        out.sort_by_key(|c| std::cmp::Reverse((c.lamport, c.id.peer)));
        Ok(out)
    }
    fn touched_by(&self, c: &ChangeMeta) -> impl Iterator<Item = TreeID> {
        self.doc.doc.get_changed_containers_in(c.id, c.len).into_iter().filter_map(|id| match id {
            ContainerID::Normal { peer, counter, container_type: ContainerType::Map } => Some(TreeID { peer, counter }),
            _ => None,
        }).filter(|id| self.doc.tree.contains(*id))
    }

    /// The comments, each with its answers.
    pub fn comments(&self) -> Value {
        let list = |id: TreeID, kind: &str| self.all(id, kind);
        self.all(TreeParentId::Root, "comments").into_iter().flat_map(|c| list(c, "comment")).map(|c| {
            let mut one = self.plain(c, &["k"]);
            one.insert("answers".into(), list(c, "answer").into_iter().map(|a| Value::from(self.plain(a, &["k"]))).collect::<Vec<_>>().into());
            Value::from(one)
        }).collect::<Vec<_>>().into()
    }
    /// Whether these things only write, change or remove comments.
    pub fn only_comments(&self, things: &[Value]) -> bool {
        let among = |v: &Value| v.as_str().and_then(|i| TreeID::try_from(i).ok()).is_some_and(|i| self.above(i, |p| self.is(p, "comments")).is_some());
        things.iter().all(|t| match t[0].as_str() {
            Some("part") => among(&t[1]) && matches!(t[2].as_str(), Some("comment" | "answer")),
            Some("set" | "bin") => among(&t[1]),
            _ => false,
        })
    }

    /// Whether the frames of this canvas may load things from the internet.
    pub fn online(&self) -> bool {
        self.told("online").is_some()
    }

    /* ---- changing ---- */

    /// Does a list of small things as one step to undo. A thing is `[what, …]`; "=0" stands for the part that the first thing made.
    /// Gives the ids of what each made, and what of the screen changes.
    pub fn edit(&mut self, things: &[Value], who: &str) -> Res<Value> {
        self.doc.doc.commit();
        let before = self.doc.doc.oplog_frontiers();
        let mut made: Vec<Value> = vec![];
        let mut worked = HashSet::new();
        for thing in things {
            // What is approved and then changed has to be looked at again.
            let part = thing[1].as_str().and_then(|s| TreeID::try_from(s.split(['/', '#']).next()?).ok()).filter(|p| self.doc.tree.contains(*p));
            let frame = part.and_then(|p| self.frame_of(p)).filter(|f| part != Some(*f) || thing[0] == "fill" || thing[1].as_str().is_some_and(|s| s.contains('#')));
            worked.extend(frame.filter(|f| matches!(self.doc.get(*f, "status").as_deref(), Some("approved" | "implemented"))));
            let done = self.one(thing, &made);
            match done {
                Ok(id) => made.push(id.map(|i| i.to_string()).into()),
                Err(e) => {
                    // Half a step is no step: what was done of it is taken back, and only that.
                    if self.one_step { self.undo.group_end() }
                    let steps = self.undo.undo_count();
                    self.doc.doc.commit();
                    if self.doc.doc.oplog_frontiers() != before {
                        self.undo.undo()?;
                        // When it had changed nothing in the end, the step before it went along.
                        if self.undo.undo_count() < steps {
                            self.undo.redo()?;
                        }
                        // It is not there to do again either.
                        self.redos = Some(0);
                        self.save()?;
                    }
                    if self.one_step { self.undo.group_start()? }
                    let _ = self.changed();
                    return Err(format!("{thing}: {e}").into());
                }
            }
        }
        for f in worked {
            self.doc.tree.get_meta(f)?.insert("status", "review")?;
        }
        if who != "me" {
            self.doc.doc.set_next_commit_origin(&format!("agent {who}"));
            self.doc.doc.set_next_commit_message(who);
        }
        self.redos = None;
        self.save()?;
        Ok(json!({ "made": made, "changed": self.changed() }))
    }
    /// Takes over the HTML of a frame or part that somebody changed. What stands in a copy of a component is not changed there.
    pub fn rewrite(&mut self, part: TreeID, html: &str, who: &str) -> Res<Value> {
        let frame = self.is(part, "frame");
        if let Some(copy) = self.doc.strange(&if frame { parse(html) } else { piece(html, &self.inside(part)) }) {
            let name = self.doc.get(copy, "of").and_then(|m| self.doc.get(TreeID::try_from(&*m).ok()?, "@data-o-component")).unwrap_or_default();
            return Err(format!("This changes something in a copy of the component “{name}” ({copy}). Change that copy by its settings, or the component itself.").into());
        }
        self.edit(&[json!([if frame { "fill" } else { "become" }, part.to_string(), html])], who)
    }
    /// Everything until it ends is one step to undo.
    pub fn as_one(&mut self, on: bool) -> Res<()> {
        self.doc.doc.commit();
        if self.one_step != on {
            if on { self.undo.group_start()? } else { self.undo.group_end() }
            self.one_step = on;
        }
        Ok(())
    }
    fn can_redo(&self) -> bool {
        self.undo.can_redo() && self.redos != Some(0)
    }
    pub fn undo(&mut self, redo: bool) -> Res<Value> {
        let done = if !redo { self.undo.undo()? } else { self.can_redo() && self.undo.redo()? };
        if let (Some(n), true) = (&mut self.redos, done) {
            *n = if redo { *n - 1 } else { *n + 1 };
        }
        self.save()?;
        Ok(json!({ "done": done, "changed": self.changed() }))
    }

    fn one(&mut self, thing: &Value, made: &[Value]) -> Res<Option<TreeID>> {
        let text = |i: usize| -> Res<&str> { Ok(thing[i].as_str().ok_or("a word is missing")?) };
        let path = |i: usize| -> Res<String> {
            let s = text(i)?;
            let (s, end) = s.split_once('#').map_or((s, ""), |(s, _)| (s, "#body"));
            Ok(match s.strip_prefix('=') {
                Some(n) => made.get(n.parse::<usize>()?).and_then(|v| v.as_str()).ok_or("made nothing")?,
                None => s,
            }.to_string() + end)
        };
        let id = |i: usize| -> Res<TreeID> {
            // "…#body": the body of a frame.
            let path = path(i)?;
            let mut id = TreeID::try_from(path.trim_end_matches("#body")).map_err(|_| "no such part")?;
            if path.ends_with("#body") {
                id = self.body(id).ok_or("a frame without a body")?;
            }
            if self.doc.tree.contains(id) { Ok(id) } else { Err("that part is gone".into()) }
        };
        let place = |i: usize| thing[i].as_u64().map(|n| n as usize);
        let tree = &self.doc.tree;
        Ok(match text(0)? {
            // ["set", part, { key: value or null }]: "name", "x", "@class", "$color", …
            "set" => {
                // A part inside a copy of a component: the copy keeps what is its own.
                let whole = path(1)?;
                let inside = whole.split_once('/').map(|(_, rest)| rest);
                let part = match whole.split_once('/') {
                    Some((copy, _)) => TreeID::try_from(copy).map_err(|_| "no such part")?,
                    None => id(1)?,
                };
                let m = tree.get_meta(part)?;
                for (key, value) in thing[2].as_object().ok_or("no values")? {
                    let number = value.as_number().filter(|_| key.starts_with('$')).map(|n| Value::String(n.to_string()));
                    let value = number.as_ref().unwrap_or(value);
                    match (inside, key.strip_prefix('$'), value) {
                        (Some(rest), None, Value::Null) if key == "own" => {
                            let own = format!("o:{rest}:");
                            let mine: Vec<String> = m.keys().map(|k| k.to_string()).filter(|k| k.starts_with(&own)).collect();
                            mine.iter().try_for_each(|k| m.delete(k))?;
                        }
                        (Some(rest), style, _) => {
                            let v = match (style, value) {
                                (_, Value::Null) => LoroValue::Null,
                                (Some(_), v) => LoroValue::List(vec![LoroValue::I64(1000), v.as_str().unwrap_or_default().into()].into()),
                                (None, v) => v.clone().into(),
                            };
                            m.insert(&format!("o:{rest}:{key}"), v)?;
                        }
                        (None, Some(prop), v) => self.doc.set_style(part, prop, v.as_str())?,
                        (None, None, Value::Null) => if m.get(key).is_some() { m.delete(key)? },
                        (None, None, Value::Number(n)) => m.insert(key, n.as_f64().unwrap_or(0.0))?,
                        (None, None, v) => {
                            if m.get(key).and_then(|v| v.into_value().ok()) != Some(v.clone().into()) {
                                m.insert(key, LoroValue::from(v.clone()))?
                            }
                        }
                    }
                }
                None
            }
            // ["fill", part, html]: what is in it. ["become", part, html]: the part itself.
            "fill" => {
                if let Some((copy, rest)) = path(1)?.split_once('/') {
                    let copy = TreeID::try_from(copy).map_err(|_| "no such part")?;
                    tree.get_meta(copy)?.insert(&format!("o:{rest}:inner"), text(2)?)?;
                    return Ok(None);
                }
                let (part, bin) = (id(1)?, self.top("bin"));
                let kind = self.doc.get(part, "k").unwrap_or_default();
                let html = self.pull(text(2)?)?;
                let nodes = if kind == "frame" { parse(&html) } else { piece(&html, &kind) };
                self.doc.fill(part, &nodes, bin)?;
                None
            }
            "become" => {
                let (part, bin) = (id(1)?, self.top("bin"));
                let html = self.pull(text(2)?)?;
                let nodes = piece(&html, &self.inside(part));
                let node = nodes.iter().find(|n| !n.is_text()).ok_or("no element")?;
                let same = node.like(&self.doc.get(part, "k").unwrap_or_default());
                // A component stays the same part, or its copies would lose it, also when it becomes another kind of element.
                if same || !node.like("#use") && self.doc.get(part, "@data-o-component").is_some() {
                    if !same {
                        self.doc.tree.get_meta(part)?.insert("k", node.kind.as_str())?;
                    }
                    self.doc.become_(part, node, bin)?;
                    Some(part)
                } else {
                    let (parent, at) = self.stands(part)?;
                    self.doc.tree.mov(part, bin)?;
                    Some(self.doc.put(parent, Some(at), node)?)
                }
            }
            // ["add", parent, place or null, html]: gives the last element of it.
            "add" => {
                let parent = id(1)?;
                let html = self.pull(text(3)?)?;
                let (mut at, mut last) = (place(2), None);
                for node in piece(&html, &self.doc.get(parent, "k").unwrap_or_default()) {
                    let new = self.doc.put(parent, at, &node)?;
                    at = at.map(|a| a + 1);
                    last = if node.is_text() { last.or(Some(new)) } else { Some(new) };
                }
                last
            }
            // ["frame", page, { name, x, y, w, h, … }, html, place]
            "frame" => {
                let page = id(1)?;
                let html = self.pull(text(3)?)?;
                let frame = self.doc.frame(page, "Frame", &html)?;
                let m = self.doc.tree.get_meta(frame)?;
                for (key, value) in thing[2].as_object().into_iter().flatten() {
                    match value.as_f64() {
                        Some(n) => m.insert(key, n)?,
                        None => m.insert(key, LoroValue::from(value.clone()))?,
                    }
                }
                if let Some(at) = place(4) {
                    self.doc.tree.mov_to(frame, page, at)?;
                }
                Some(frame)
            }
            // ["part", parent or null, kind, { values }]: a page, a token, a rule…
            "part" => {
                let kind = text(2)?;
                let (part, m) = if thing[1].is_null() { self.doc.part(TreeParentId::Root, kind) } else { self.doc.part(id(1)?, kind) };
                for (key, value) in thing[3].as_object().into_iter().flatten() {
                    m.insert(key, LoroValue::from(value.clone()))?;
                }
                Some(part)
            }
            // ["move", part, parent or null, place or null]
            "move" => {
                let part = id(1)?;
                let parent = if thing[2].is_null() { TreeParentId::Root } else { id(2)?.into() };
                match place(3) {
                    Some(at) => tree.mov_to(part, parent, at.min(tree.children_num(parent).unwrap_or(0)))?,
                    None => tree.mov(part, parent)?,
                }
                Some(part)
            }
            // ["before", part, parent, the part it comes before or null]
            "before" => {
                let (part, parent) = (id(1)?, if thing[2].is_null() { TreeParentId::Root } else { id(2)?.into() });
                if thing[3].is_null() { tree.mov(part, parent)? } else { tree.mov_before(part, id(3)?)? }
                Some(part)
            }
            // ["copy", part, parent, place or null]: with everything in it.
            "copy" => Some(self.doc.double(id(1)?, id(2)?, place(3))?),
            "bin" => {
                let part = id(1)?;
                if let Ok((parent, at)) = self.stands(part) {
                    self.doc.tree.get_meta(part)?.insert("was", format!("{parent} {at}"))?;
                }
                self.doc.tree.mov(part, self.top("bin"))?;
                None
            }
            // ["home", part]: out of the bin, back to where it stood; or, when that is gone, in the part that is given.
            "home" => {
                let part = id(1)?;
                let was = self.doc.get(part, "was").and_then(|w| w.split_once(' ').and_then(|(p, at)| Some((TreeID::try_from(p).ok()?, at.parse::<usize>().ok()?))));
                let bin = self.top("bin");
                let (parent, at) = match was.filter(|(p, _)| self.doc.tree.contains(*p) && self.above(*p, |p| p == bin).is_none()) {
                    Some(there) => there,
                    None => (id(2)?, usize::MAX),
                };
                self.doc.tree.mov_to(part, parent, at.min(self.doc.tree.children_num(parent).unwrap_or(0)))?;
                Some(part)
            }
            // ["prop", component, name, new name]: a setting gets another name, also where it is used and in every copy.
            "prop" => {
                let (main, old, new) = (id(1)?, text(2)?, text(3)?);
                let mut props: Vec<Value> = serde_json::from_str(&self.doc.get(main, "@data-o-props").unwrap_or_default())?;
                if new.is_empty() || new.contains([' ', ':', '=', '!']) || props.iter().any(|p| p["name"] == new) {
                    return Err("there is a setting with that name already, or it has a space in it".into());
                }
                props.iter_mut().filter(|p| p["name"] == old).for_each(|p| p["name"] = new.into());
                tree.get_meta(main)?.insert("@data-o-props", Value::from(props).to_string())?;
                let mut inside = vec![];
                self.doc.any(main, &mut |n| { inside.push(n); false });
                for n in inside {
                    if let Some(bind) = self.doc.get(n, "@data-o-bind") {
                        let now: Vec<String> = bind.split(' ').map(|b| b.split_once(':').filter(|(_, name)| *name == old).map_or(b.into(), |(what, _)| format!("{what}:{new}"))).collect();
                        if now.join(" ") != bind { tree.get_meta(n)?.insert("@data-o-bind", now.join(" "))? }
                    }
                    if let Some(only) = self.doc.get(n, "@data-o-if") {
                        let (not, rest) = only.strip_prefix('!').map_or(("", &*only), |r| ("!", r));
                        let (name, value) = rest.split_once('=').map_or((rest, String::new()), |(n, v)| (n, format!("={v}")));
                        if name == old { tree.get_meta(n)?.insert("@data-o-if", format!("{not}{new}{value}"))? }
                    }
                }
                for n in tree.nodes().into_iter().filter(|n| self.is(*n, "#use") && self.doc.get(*n, "of") == Some(main.to_string())) {
                    if let Some(v) = self.doc.get(n, &format!("p:{old}")) {
                        tree.get_meta(n)?.insert(&format!("p:{new}"), v)?;
                        tree.get_meta(n)?.delete(&format!("p:{old}"))?;
                    }
                }
                None
            }
            // ["back", part, version]: as it was then.
            "back" => {
                let (part, bin) = (id(1)?, self.top("bin"));
                let old = self.old(part, text(2)?)?;
                self.doc.return_to(&old, part, bin)?;
                Some(part)
            }
            // ["words", text, from, how many, others]: letters in a piece of text.
            "words" => {
                let Some(ValueOrContainer::Container(Container::Text(t))) = tree.get_meta(id(1)?)?.get("t") else { return Err("that is no text".into()) };
                let (from, many) = (place(2).ok_or("where?")?, place(3).ok_or("how many?")?);
                t.delete(from, many)?;
                t.insert(from, text(4)?)?;
                None
            }
            // ["forget", copy, "o:…"]: what the copy of a component changed by itself, everything that begins so.
            "forget" => {
                let m = tree.get_meta(id(1)?)?;
                let begin = text(2)?;
                let mine: Vec<String> = m.keys().map(|k| k.to_string()).filter(|k| k.starts_with(begin) && k.starts_with(['o', 'p']) && k.contains(':')).collect();
                mine.iter().try_for_each(|k| m.delete(k))?;
                None
            }
            // ["detach", copy]: it becomes ordinary layers.
            "detach" => {
                let part = id(1)?;
                let html = self.doc.outer(part, false);
                let (parent, at) = self.stands(part)?;
                let node = piece(&html, "body").into_iter().find(|n| !n.is_text()).ok_or("its component is gone")?;
                self.doc.tree.mov(part, self.top("bin"))?;
                Some(self.doc.put(parent, Some(at), &node)?)
            }
            what => return Err(format!("{what}?").into()),
        })
    }
    /// The kind of element a part stands in.
    fn inside(&self, id: TreeID) -> String {
        match self.doc.tree.parent(id) {
            Some(TreeParentId::Node(p)) => self.doc.get(p, "k").unwrap_or_default(),
            _ => "body".into(),
        }
    }
    pub fn stands(&self, id: TreeID) -> Res<(TreeID, usize)> {
        let Some(TreeParentId::Node(parent)) = self.doc.tree.parent(id) else { return Err("it stands nowhere".into()) };
        let at = self.doc.tree.children(parent).unwrap_or_default().iter().position(|c| *c == id).ok_or("it stands nowhere")?;
        Ok((parent, at))
    }
    /// Pictures and fonts written inside HTML become assets of the file.
    fn pull(&mut self, html: &str) -> Res<String> {
        let (mut out, mut rest) = (String::with_capacity(html.len()), html);
        while let Some(i) = rest.find(";base64,") {
            let end = i + 8 + rest[i + 8..].find(|c: char| !c.is_ascii_alphanumeric() && !"+/=".contains(c)).unwrap_or(rest.len() - i - 8);
            match (rest[..i].rfind("data:"), base64(&rest[i + 8..end])) {
                (Some(start), Some(bytes)) => {
                    out += &rest[..start];
                    out += &format!("asset:{}", self.log.keep(&rest[start + 5..i], &bytes)?);
                }
                _ => out += &rest[..end],
            }
            rest = &rest[end..];
        }
        Ok(out + rest)
    }

    /* ---- what others did ---- */

    pub fn version(&self) -> VersionVector {
        self.doc.doc.oplog_vv()
    }
    /// Everything somebody with this version does not have yet.
    pub fn since(&self, theirs: &VersionVector) -> Res<Vec<u8>> {
        Ok(self.doc.doc.export(ExportMode::updates(theirs))?)
    }
    /// Takes in what somebody else did. Nobody's work gets lost: what one threw away while the other worked on it comes back, and when
    /// both changed one value, one of them shows and both are told. Gives what of the screen changes, and those notes.
    pub fn take(&mut self, bytes: &[u8]) -> Res<(Value, Vec<String>)> {
        self.save()?;
        let mine = self.version();
        self.doc.doc.import(bytes)?;
        let now = self.version();
        // Their side is what came, without what only we have.
        let base = self.doc.doc.vv_to_frontiers(&mine.intersection(&self.theirs(bytes).unwrap_or_else(|| now.clone())));
        let notes = if self.doc.doc.vv_to_frontiers(&mine) == base || now == mine { vec![] } else { self.both(&base, &mine, bytes)? };
        self.doc.doc.set_next_commit_origin("agent others");
        self.save()?;
        Ok((self.changed(), notes))
    }
    /// The version somebody had who sent this: everything in it, and what that was built on.
    fn theirs(&self, bytes: &[u8]) -> Option<VersionVector> {
        let meta = LoroDoc::decode_import_blob_meta(bytes, false).ok()?;
        let ends: Vec<ID> = meta.partial_end_vv.iter().filter(|(_, c)| **c > 0).map(|(p, c)| ID::new(*p, c - 1)).collect();
        let mut out = VersionVector::default();
        for id in ends {
            let vv = self.doc.doc.frontiers_to_vv(&Frontiers::from(id))?;
            out.merge(&vv);
        }
        Some(out)
    }
    fn both(&mut self, base: &Frontiers, mine: &VersionVector, bytes: &[u8]) -> Res<Vec<String>> {
        let Some(theirs) = self.theirs(bytes) else { return Ok(vec![]) };
        let doc = &self.doc.doc;
        let part = |c: &ContainerID| match c {
            ContainerID::Normal { peer, counter, container_type: ContainerType::Map } => Some(TreeID { peer: *peer, counter: *counter }),
            _ => None,
        };
        type Changes = BTreeMap<(TreeID, String), String>;
        let changes = |vv: &VersionVector| -> Res<(Changes, Vec<(TreeID, TreeParentId)>)> {
            let (mut values, mut binned) = (Changes::new(), vec![]);
            for (cid, d) in doc.diff(base, &doc.vv_to_frontiers(vv))?.iter() {
                match d {
                    Diff::Map(m) => if let Some(id) = part(cid) {
                        values.extend(m.updated.iter().map(|(k, v)| ((id, k.to_string()), v.as_ref().map(|v| format!("{v:?}")).unwrap_or_default())));
                    },
                    Diff::Tree(t) => for i in &t.diff {
                        if let TreeExternalDiff::Move { parent: TreeParentId::Node(p), old_parent, .. } = &i.action && self.is(*p, "bin") {
                            binned.push((i.target, *old_parent));
                        }
                    },
                    _ => {}
                }
            }
            Ok((values, binned))
        };
        let ((ours, our_bin), (others, their_bin)) = (changes(mine)?, changes(&theirs)?);
        let what = |id: TreeID| {
            let get = |k| self.doc.get(id, k);
            get("name").or_else(|| get("@data-o-name")).or_else(|| get("@data-o-component")).or_else(|| get("k")).unwrap_or_default()
        };
        let mut notes = vec![];
        for (thrown, touched) in [(&our_bin, &others), (&their_bin, &ours)] {
            for (id, old) in thrown {
                if touched.keys().any(|(n, key)| key != "was" && self.above(*n, |p| p == *id).is_some()) {
                    self.doc.tree.mov(*id, *old)?;
                    notes.push(format!("“{}” was thrown away by one and changed by the other, so it is back.", what(*id)));
                }
            }
        }
        for ((id, key), a) in &ours {
            if key != "was" && others.get(&(*id, key.clone())).is_some_and(|b| a != b) {
                notes.push(format!("You both changed “{}” of “{}”. One of the two shows.", key.trim_start_matches(['$', '@']), what(*id)));
            }
        }
        notes.truncate(5);
        Ok(notes)
    }
    /// Pictures and fonts that are used here, but whose bytes are not in the file yet.
    pub fn missing(&self) -> Vec<String> {
        let mut out = BTreeSet::new();
        self.each_asset(|_, name| if !self.log.has(name) { out.insert(name.to_string()); });
        out.into_iter().collect()
    }
    /// The frames that show this picture or font.
    pub fn using(&self, asset: &str) -> Vec<TreeID> {
        let mut out = HashSet::new();
        self.each_asset(|part, name| if name == asset { out.extend(self.frame_of(part)); });
        out.into_iter().collect()
    }
    fn each_asset(&self, mut f: impl FnMut(TreeID, &str)) {
        for n in self.doc.tree.nodes() {
            let Ok(m) = self.doc.tree.get_meta(n) else { continue };
            m.for_each(|key, v| {
                let mut look = |v: &str| v.split("asset:").skip(1).filter_map(|r| r.get(..64)).for_each(|name| f(n, name));
                match v {
                    ValueOrContainer::Value(LoroValue::String(s)) if key == "asset" && s.len() == 64 => look(&format!("asset:{}", &*s)),
                    ValueOrContainer::Value(LoroValue::String(s)) => look(&s),
                    ValueOrContainer::Value(LoroValue::List(l)) => if let Some(LoroValue::String(s)) = l.get(1) { look(s) },
                    ValueOrContainer::Container(Container::Text(t)) => look(&t.to_string()),
                    _ => {}
                }
            });
        }
    }

    /* ---- what the screen has to do ---- */

    /// What changed since the last time, as the screen needs it: for each frame a few small pieces, and the outline when pages or
    /// frames themselves changed.
    pub fn changed(&mut self) -> Value {
        let mut t = std::mem::take(&mut *self.touched.lock().unwrap());
        let doc = &self.doc;
        let (mut frames, mut outline, mut dressed, mut said) = (BTreeMap::<TreeID, Vec<Value>>::new(), t.top, false, false);
        let mut reload = HashSet::new();
        // A part of a component changed: so did all its copies, and the copies of what those stand in.
        let mut mains = HashSet::new();
        let main = |id| self.above(id, |p| doc.get(p, "@data-o-component").is_some());
        mains.extend(t.keys.iter().map(|(id, _)| *id).chain(t.kids.iter().copied()).filter_map(main));
        if !mains.is_empty() {
            let uses: Vec<(TreeID, String)> = doc.tree.nodes().into_iter().filter(|n| self.is(*n, "#use")).filter_map(|n| Some((n, doc.get(n, "of")?))).collect();
            let mut next: Vec<TreeID> = mains.iter().copied().collect();
            while let Some(one) = next.pop() {
                for (copy, _) in uses.iter().filter(|(_, of)| *of == one.to_string()) {
                    if t.keys.insert((*copy, "of".into())) {
                        next.extend(main(*copy).filter(|m| mains.insert(*m)));
                    }
                }
            }
        }
        let kind = |id| doc.get(id, "k").unwrap_or_default();
        let new = |id| self.above(id, |p| t.fresh.contains(&p)).is_some();
        let mut parts = BTreeMap::<TreeID, BTreeSet<&str>>::new();
        for (id, key) in &t.keys {
            parts.entry(*id).or_default().insert(key);
        }
        for (id, keys) in &parts {
            match &*kind(*id) {
                "page" | "frame" => outline = true,
                "token" | "theme" | "font" => dressed = true,
                "comment" | "answer" => said = true,
                _ => {
                    let Some(frame) = self.frame_of(*id).filter(|_| !new(*id)) else { continue };
                    if keys.contains("k") || self.above(*id, |p| kind(p) == "script").is_some() {
                        reload.insert(frame);
                        continue;
                    }
                    let out = frames.entry(frame).or_default();
                    if let Some(style) = self.above(*id, |p| kind(p) == "style") {
                        out.push(json!({ "id": style.to_string(), "css": doc.css(style) }));
                    } else if kind(*id) == "#use" {
                        out.push(json!({ "id": id.to_string(), "html": doc.outer(*id, true) }));
                    } else if keys.contains("t") {
                        if let Some(TreeParentId::Node(p)) = doc.tree.parent(*id) { t.kids.insert(p); }
                    } else {
                        let (.., attrs, css) = doc.values(*id, &Default::default());
                        let mut one = json!({ "id": id.to_string() });
                        if keys.iter().any(|k| k.starts_with('$')) {
                            one["style"] = css.into();
                        }
                        let named: Map<String, Value> = keys.iter().filter_map(|k| k.strip_prefix('@')).map(|k| (k.into(), attrs.get(k).cloned().into())).collect();
                        if !named.is_empty() {
                            one["attrs"] = named.into();
                        }
                        out.push(one);
                    }
                }
            }
        }
        for id in &t.kids {
            match &*kind(*id) {
                "page" => outline = true,
                "bin" | "" => {}
                "tokens" | "themes" | "fonts" => dressed = true,
                "comments" | "comment" => said = true,
                "frame" => drop(reload.insert(*id)),
                k => {
                    let Some(frame) = self.frame_of(*id).filter(|_| !new(*id)) else { continue };
                    let within = |what: &str| self.above(*id, |p| kind(p) == what);
                    if k == "script" || doc.tree.children(*id).unwrap_or_default().iter().any(|c| (t.fresh.contains(c) || t.moved.contains(c)) && doc.any(*c, &mut |i| kind(i) == "script")) {
                        reload.insert(frame);
                    } else if let Some(style) = within("style") {
                        frames.entry(frame).or_default().push(json!({ "id": style.to_string(), "css": doc.css(style) }));
                    } else if let Some(copy) = within("#use") {
                        frames.entry(frame).or_default().push(json!({ "id": copy.to_string(), "html": doc.outer(copy, true) }));
                    } else {
                        let kids: Vec<Value> = doc.tree.children(*id).unwrap_or_default().into_iter().map(|c| match &*kind(c) {
                            "#text" => json!({ "text": doc.get(c, "t") }),
                            _ if t.fresh.contains(&c) || t.moved.contains(&c) => json!({ "id": c.to_string(), "html": doc.outer(c, true) }),
                            _ => json!({ "id": c.to_string() }),
                        }).collect();
                        frames.entry(frame).or_default().push(json!({ "id": id.to_string(), "kids": kids }));
                    }
                }
            }
        }
        let mut out = json!({ "undo": self.undo.can_undo(), "redo": self.can_redo() });
        for f in &reload {
            frames.remove(f);
        }
        let gone: Vec<TreeID> = reload.iter().chain(frames.keys()).copied().collect();
        outline |= gone.iter().any(|f| self.scripted.remove(f).is_some_and(|was| was != doc.any(*f, &mut |i| kind(i) == "script")));
        out["frames"] = frames.into_iter().map(|(f, p)| (f.to_string(), Value::from(p))).collect::<Map<_, _>>().into();
        out["reload"] = reload.iter().map(|f| f.to_string()).collect::<Vec<_>>().into();
        if dressed {
            out["dress"] = self.dress().into();
        }
        if said {
            out["comments"] = self.comments();
        }
        if outline {
            out["outline"] = self.outline();
        }
        out
    }

    /// The style sheet that comes before everything in every frame: fonts of the canvas, and its tokens.
    pub fn dress(&self) -> String {
        let mut out = String::new();
        for f in self.all(TreeParentId::Root, "fonts").into_iter().flat_map(|p| self.all(p, "font")) {
            let get = |k: &str, or: &str| self.doc.get(f, k).unwrap_or(or.into());
            out += &format!("@font-face{{font-family:\"{}\";src:url(asset:{});font-weight:{};font-style:{};font-display:block{}}}", get("name", "").replace(['"', '\\'], ""), get("asset", ""), get("weight", "400"), get("style", "normal"), self.doc.get(f, "range").map(|r| format!(";unicode-range:{r}")).unwrap_or_default());
        }
        let tokens: Vec<TreeID> = self.all(TreeParentId::Root, "tokens").into_iter().flat_map(|p| self.all(p, "token")).collect();
        let clean = |v: String| v.replace(['{', '}', ';', '<'], "");
        let mut set = |before: String, key: &str| {
            let all: String = tokens.iter().filter_map(|t| Some(format!("--{}:{};", clean(self.doc.get(*t, "name")?), clean(self.doc.get(*t, key)?)))).collect();
            if !all.is_empty() {
                out += &format!("{before}{{{all}}}");
            }
        };
        set(":root".into(), "v");
        for theme in self.all(TreeParentId::Root, "themes").into_iter().flat_map(|p| self.all(p, "theme")).filter_map(|t| self.doc.get(t, "name")) {
            set(format!("[data-theme=\"{}\"]", clean(theme.clone()).replace('"', "")), &format!("v:{theme}"));
        }
        out
    }

    /// The whole page of a frame. `ids`: for our own screen.
    pub fn page(&self, frame: TreeID, ids: bool, before: &str) -> String {
        let mut html = self.doc.html(frame, ids);
        if let Some(theme) = self.doc.get(frame, "theme").filter(|t| !t.is_empty()) {
            html = html.replacen("<html", &format!("<html data-theme=\"{}\"", theme.replace(['"', '&', '<'], "")), 1);
        }
        if self.doc.get(frame, "loose").is_some() || self.doc.tree.get_meta(frame).is_ok_and(|m| m.get("loose").is_some()) {
            html = html.replacen("<html", "<html data-o-loose=\"\"", 1);
        }
        let (dress, hides) = (self.dress(), if html.contains("data-o-hidden=") { "[data-o-hidden]{display:none!important}" } else { "" });
        let own = if ids || !dress.is_empty() || !hides.is_empty() { format!("<style data-o-dress>{dress}{}</style>", if ids { "" } else { hides }) } else { String::new() };
        let at = html.find("<head").and_then(|h| Some(h + html[h..].find('>')? + 1)).unwrap_or(0);
        html.insert_str(at, &format!("{before}{own}"));
        html
    }

    /// A frame or layer as HTML that needs no other file: pictures and fonts stand in it.
    pub fn whole(&mut self, part: TreeID) -> String {
        let html = if self.frame_of(part) == Some(part) { self.page(part, false, "") } else { self.doc.outer(part, false) };
        let mut out = String::with_capacity(html.len());
        for (i, piece) in html.split("asset:").enumerate() {
            match piece.get(..64).filter(|_| i > 0).and_then(|name| self.log.asset(name)) {
                Some((kind, bytes)) => out += &format!("data:{kind};base64,{}{}", to_base64(&bytes), &piece[64..]),
                None => out += &format!("{}{piece}", if i > 0 { "asset:" } else { "" }),
            }
        }
        out
    }

    /// Fills the first page from a folder with HTML files and a `frames.json` that says where each stands.
    pub fn take_in(&mut self, folder: &Path) -> Res<()> {
        let list: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(folder.join("frames.json"))?)?;
        let page = self.top("page").to_string();
        for f in &list {
            let html = std::fs::read_to_string(folder.join(f["file"].as_str().ok_or("a frame without a file")?))?;
            let values = json!({ "name": f["title"], "x": f["x"], "y": f["y"], "w": f["w"], "h": f["h"] });
            self.one(&json!(["frame", page, values, html]), &[])?;
        }
        self.save()?;
        Ok(self.log.sync()?)
    }
}

pub fn base64(text: &str) -> Option<Vec<u8>> {
    let (mut out, mut bits, mut have) = (Vec::with_capacity(text.len() / 4 * 3), 0u32, 0);
    for c in text.trim_end_matches('=').bytes() {
        let six = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".iter().position(|b| *b == c)?;
        bits = bits << 6 | six as u32;
        have += 6;
        if have >= 8 {
            have -= 8;
            out.push((bits >> have) as u8);
        }
    }
    Some(out)
}

pub fn to_base64(bytes: &[u8]) -> String {
    let signs = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    bytes.chunks(3).flat_map(|c| {
        let n = c.iter().fold(0u32, |n, b| n << 8 | *b as u32) << (8 * (3 - c.len()));
        (0..4).map(move |i| if i <= c.len() { signs[(n >> (18 - 6 * i)) as usize & 63] as char } else { '=' })
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blank(name: &str) -> (Canvas, String) {
        let path = std::env::temp_dir().join(format!("design-{name}-{}.design", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let c = Canvas::open(&path).unwrap();
        let page = c.top("page").to_string();
        (c, page)
    }
    fn html(c: &Canvas, frame: &str) -> String {
        c.doc.html(TreeID::try_from(frame).unwrap(), false)
    }

    /// A step that fails at its very first thing takes nothing back, and leaves nothing to undo or redo.
    #[test]
    fn what_fails_takes_nothing_along() {
        let (mut c, page) = blank("fails");
        let f = c.edit(&[json!(["frame", page, { "name": "A" }, "<body><p>one</p></body>"])], "me").unwrap()["made"][0].as_str().unwrap().to_string();
        c.edit(&[json!(["set", f, { "x": 40 }])], "me").unwrap();
        for (things, who) in [(json!([["set", "body", { "x": 1 }]]), "me"), (json!([["set", f, { "x": 99 }], ["bin", "9@9"]]), "claude"), (json!([["add", format!("{f}#body"), null, "<b>x</b>"], ["bin", "9@9"]]), "me")] {
            assert!(c.edit(things.as_array().unwrap(), who).is_err());
            assert_eq!((c.doc.number(TreeID::try_from(&*f).unwrap(), "x"), html(&c, &f).contains("<b>")), (Some(40.0), false), "{things}");
        }
        assert_eq!(c.undo(true).unwrap()["done"], false);
        assert_eq!(c.undo(false).unwrap()["done"], true);
        assert_eq!(c.doc.number(TreeID::try_from(&*f).unwrap(), "x"), None);
        std::fs::remove_file(&c.path).unwrap();
    }
    /// HTML that goes out to be changed and comes back leaves copies of components what they are, with their settings.
    #[test]
    fn copies_survive_html() {
        let (mut c, page) = blank("source");
        let made = c.edit(&[
            json!(["frame", page, { "name": "A" }, "<body><h1>Title</h1></body>"]),
            json!(["add", "=0#body", null, "<button data-o-component=\"Pill\" data-o-props='[{\"name\":\"Label\",\"type\":\"text\",\"default\":\"Go\"}]'><span data-o-bind=\"text:Label\">Go</span></button>"]),
            json!(["part", "=0#body", "#use", {}]), json!(["frame", page, { "name": "B" }, "<body></body>"]),
        ], "me").unwrap()["made"].clone();
        let [f, main, copy, other] = [0, 1, 2, 3].map(|i| made[i].as_str().unwrap().to_string());
        let id = |s: &str| TreeID::try_from(s).unwrap();
        c.edit(&[json!(["set", copy, { "of": main, "p:Label": "Buy", "$color": "red" }])], "me").unwrap();
        let first = c.versions(id(&f), 9).unwrap()[0]["v"].as_str().unwrap().to_string();
        let source = c.doc.source(id(&f));
        assert!(source.contains(&format!("data-o-copy=\"{main}\"")) && source.matches("data-o=").count() == 2, "{source}");
        // One word changed: the copy is still that copy.
        c.rewrite(id(&f), &source.replace("Title", "Other"), "claude").unwrap();
        let same = |c: &Canvas| c.doc.get(id(&copy), "p:Label").as_deref() == Some("Buy") && c.frame_of(id(&copy)) == Some(id(&f)) && html(c, &f).contains(">Buy<");
        assert!(same(&c) && html(&c, &f).contains("Other"));
        // Something inside the copy: that is said, not silently lost.
        assert!(c.rewrite(id(&f), &source.replace(">Buy<", ">Sell<"), "claude").is_err_and(|e| e.to_string().contains("Pill")));
        // In another frame: a second copy with the same settings; the first stays where it is.
        c.edit(&[json!(["fill", other, source.replace("data-o-component=\"Pill\"", "")])], "me").unwrap();
        assert!(same(&c) && html(&c, &other).contains(">Buy<") && c.components()[0]["used"] == 2, "{}", c.components());
        // Taken out and changed, and then back as it was.
        c.edit(&[json!(["set", copy, { "p:Label": "Later" }]), json!(["bin", copy])], "me").unwrap();
        c.edit(&[json!(["back", f, first])], "me").unwrap();
        assert!(same(&c) && html(&c, &f).contains("Title"), "{}", html(&c, &f));
        // In a canvas without that component it is what it looks like.
        let (mut d, page) = blank("source2");
        let g = d.edit(&[json!(["frame", page, { "name": "C" }, source])], "me").unwrap()["made"][0].as_str().unwrap().to_string();
        assert!(html(&d, &g).contains("Buy") && !html(&d, &g).contains("data-o-copy"), "{}", html(&d, &g));
        std::fs::remove_file(&c.path).unwrap();
        std::fs::remove_file(&d.path).unwrap();
    }

    /// The test frames go into a file and come out of it again after opening: the same every time, with every picture and font in it.
    #[test]
    fn frames_survive_the_file() {
        let (mut a, _) = blank("survive");
        a.take_in(Path::new("spikes/frames")).unwrap();
        let mut b = Canvas::open(&a.path).unwrap();
        assert_eq!(a.outline()["pages"], b.outline()["pages"]);
        let page = b.top("page");
        let frames = b.all(page, "frame");
        assert_eq!(frames.len(), 10);
        let mut assets = 0;
        for f in frames {
            let html = b.doc.html(f, false);
            assert_eq!(html, a.doc.html(f, false));
            assert_eq!(b.doc.html(b.doc.frame(page, "again", &html).unwrap(), false), html);
            assert!(!html.contains(";base64,"));
            for name in html.split("asset:").skip(1) {
                let (kind, bytes) = b.log.asset(&name[..64]).unwrap();
                assert!(kind.contains('/') && bytes.len() > 1000);
                assets += 1;
            }
            // Giving a frame its own HTML back changes nothing at all.
            b.save().unwrap();
            let before = b.doc.doc.oplog_vv();
            b.edit(&[json!(["fill", f.to_string(), b.doc.html(f, true)])], "me").unwrap();
            assert_eq!(before, b.doc.doc.oplog_vv(), "{f}");
        }
        assert!(assets >= 8);
        std::fs::remove_file(&a.path).unwrap();
    }

    /// Everything that can be done can be undone and done again, and the screen hears exactly what changed.
    #[test]
    fn a_step_and_back() {
        let (mut c, page) = blank("step");
        let page_html = "<!DOCTYPE html><html><head><style>.a{color:red;margin:0}</style></head><body><p class=\"a\">one</p><p>two <b>bold</b></p></body></html>";
        let r = c.edit(&[json!(["frame", page, { "x": 1, "w": 100 }, page_html])], "me").unwrap();
        let f = r["made"][0].as_str().unwrap().to_string();
        assert_eq!(r["changed"]["outline"]["pages"][0]["frames"][0]["x"], 1.0);
        let first = html(&c, &f);
        let ids: Vec<String> = c.doc.html(TreeID::try_from(&*f).unwrap(), true).split("data-o=\"").skip(1).map(|s| s[..s.find('"').unwrap()].into()).collect();
        let [_, _, style, body, one, two, bold] = &ids[..] else { panic!("{ids:?}") };
        let steps = [
            json!([["set", one, { "$color": "blue", "$left": "3px", "@title": "x" }]]),
            json!([["set", one, { "$color": null, "@class": null }], ["set", f, { "x": 5 }]]),
            json!([["add", body, 1, "<div style='left:1px'>new<i>est</i></div>"], ["move", two, "=0", 0]]),
            json!([["copy", one, body, null], ["bin", one]]),
            json!([["fill", two, "two <b>bolder</b> <u>x</u>"]]),
            json!([["add", body, 0, "<p>x</p>"], ["become", "=0", "<h1>head</h1>"]]),
            json!([["fill", style, ".a{color:green;margin:0}.b{top:0}"]]),
        ];
        let mut states = vec![first];
        for s in &steps {
            let r = c.edit(s.as_array().unwrap(), "me").unwrap();
            assert!(!r["changed"]["frames"][&f].is_null() || !r["changed"]["reload"][0].is_null(), "{r}");
            states.push(html(&c, &f));
        }
        assert!(states[4].contains("two") && states[5].contains("<b>bolder</b> <u>x</u>"));
        assert!(html(&c, &f).contains(".a{color:green;margin:0}\n.b{top:0}"));
        for s in states.iter().rev().skip(1) {
            assert_eq!(c.undo(false).unwrap()["done"], true);
            assert_eq!(&html(&c, &f), s);
        }
        for s in states.iter().skip(1) {
            c.undo(true).unwrap();
            assert_eq!(&html(&c, &f), s);
        }
        // A change of text says only that; a change of style only the style.
        let r = c.edit(&[json!(["set", bold, { "$color": "red" }])], "me").unwrap();
        assert_eq!(r["changed"]["frames"][&f], json!([{ "id": bold, "style": "color:red" }]));
        // A step that cannot be done leaves nothing behind. What an agent did is not undone.
        let before = html(&c, &f);
        assert!(c.edit(&[json!(["set", bold, { "$color": "pink" }]), json!(["bin", "9@9"])], "me").is_err());
        assert_eq!(html(&c, &f), before);
        c.edit(&[json!(["set", body, { "$color": "gray" }])], "claude").unwrap();
        c.undo(false).unwrap();
        assert!(html(&c, &f).contains("<body style=\"color:gray\">") && !html(&c, &f).contains("color:red\""));
        let again = Canvas::open(&c.path).unwrap();
        assert_eq!(html(&again, &f), html(&c, &f));
        std::fs::remove_file(&c.path).unwrap();
    }

    /// A copy follows its component, except in what is its own.
    #[test]
    fn copies_follow() {
        let (mut c, page) = blank("copies");
        let r = c.edit(&[
            json!(["frame", page, {}, "<body></body>"]),
            json!(["frame", page, {}, "<body></body>"]),
        ], "me").unwrap();
        let (f, g) = (r["made"][0].as_str().unwrap().to_string(), r["made"][1].as_str().unwrap().to_string());
        let body = |c: &Canvas, f: &str| c.doc.html(TreeID::try_from(f).unwrap(), true).split("<body data-o=\"").nth(1).unwrap().split('"').next().unwrap().to_string();
        let (a, b) = (body(&c, &f), body(&c, &g));
        let props = r#"[{"name":"label","type":"text","default":"Go"},{"name":"big","type":"bool","default":false}]"#;
        let button = format!("<button data-o-component='Button' style='color:red' data-o-props='{props}'><b data-o-bind='text:label'>x</b><i data-o-if='big'>BIG</i><span data-o-slot='icon'>*</span></button>");
        let r = c.edit(&[json!(["add", a, null, button]), json!(["part", b, "#use", { "of": "" }])], "me").unwrap();
        let (main, copy) = (r["made"][0].as_str().unwrap().to_string(), r["made"][1].as_str().unwrap().to_string());
        c.edit(&[json!(["set", copy, { "of": main }])], "me").unwrap();
        assert!(html(&c, &g).contains("<button style=\"color:red\"><b data-o-bind=\"text:label\">Go</b><span data-o-slot=\"icon\">*</span></button>"), "{}", html(&c, &g));
        let bold = c.doc.tree.children(TreeID::try_from(&*main).unwrap()).unwrap()[0].to_string();
        c.edit(&[json!(["set", format!("{copy}/{bold}"), { "$color": "blue" }]), json!(["set", copy, { "p:label": "Stop", "p:big": "true", "$left": "9px" }]), json!(["add", copy, null, "<em slot='icon'>!</em>"])], "me").unwrap();
        let r = c.edit(&[json!(["set", main, { "$color": "green" }]), json!(["set", bold, { "$color": "gray", "$top": "0" }])], "me").unwrap();
        assert_eq!(r["changed"]["frames"][&g][0]["id"], *copy);
        let shown = html(&c, &g);
        assert!(shown.contains("<button style=\"color:green;left:9px\">") && shown.contains("style=\"top:0;color:blue\">Stop</b><i data-o-if=\"big\">BIG</i>") && shown.contains("<em slot=\"icon\">!</em>"), "{shown}");
        // Its component thrown away: the copy stays as it was.
        c.edit(&[json!(["bin", main])], "me").unwrap();
        assert_eq!(html(&c, &g), shown);
        std::fs::remove_file(&c.path).unwrap();
    }

    #[test]
    fn base64_as_everybody_writes_it() {
        assert_eq!(base64("SGVsbG8=").unwrap(), b"Hello");
        assert_eq!(base64("SGVsbG8h").unwrap(), b"Hello!");
        assert_eq!(base64("SGk=").unwrap(), b"Hi");
        assert!(base64("a b").is_none());
    }
}
