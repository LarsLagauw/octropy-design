//! Canvases that several people have. Each has the whole file; what one changes goes to the others, and what was changed while they
//! were apart goes over as soon as they meet. Here is only who gets what: `net.rs` brings it there.
//!
//! A message is the length of its heading (u32), the heading in JSON, and bytes. `hello`: these canvases we share, and how far I am.
//! `changes`: what you did not have. `want`: pictures I miss. `asset`: one of them. `stop`: no longer shared. `ask`: a comment by somebody
//! who may not change anything else.
use crate::{
    app::{App, Do, free},
    canvas::{Canvas, Res},
    net::{Event, Net},
};
use loro::VersionVector;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};

/// What this computer remembers of it.
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Shared {
    path: PathBuf,
    name: String,
    /// What I may do: "edit", "comment" or "look".
    role: String,
    /// What others may do in my copy.
    with: BTreeMap<String, String>,
}
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Offer {
    name: String,
    role: String,
    from: String,
}
#[derive(Default)]
pub struct Together {
    canvases: BTreeMap<String, Shared>,
    offers: BTreeMap<String, Offer>,
    online: HashSet<String>,
    /// How far a friend is with a canvas, as long as the line stands.
    theirs: HashMap<(String, String), VersionVector>,
    /// Who asked for a picture that I miss myself.
    wanted: HashMap<String, HashSet<String>>,
}

fn message(head: Value, body: &[u8]) -> Vec<u8> {
    let head = head.to_string();
    [&(head.len() as u32).to_le_bytes(), head.as_bytes(), body].concat()
}
fn read(bytes: &[u8]) -> Option<(Value, &[u8])> {
    let (len, rest) = bytes.split_first_chunk::<4>()?;
    let (head, body) = rest.split_at_checked(u32::from_le_bytes(*len) as usize)?;
    Some((serde_json::from_slice(head).ok()?, body))
}
fn version(v: &Value) -> VersionVector {
    let hex = v.as_str().unwrap_or_default();
    let bytes: Option<Vec<u8>> = (0..hex.len() / 2).map(|i| u8::from_str_radix(hex.get(i * 2..i * 2 + 2)?, 16).ok()).collect();
    bytes.and_then(|b| VersionVector::decode(&b).ok()).unwrap_or_default()
}
fn written(v: &VersionVector) -> String {
    v.encode().iter().map(|b| format!("{b:02x}")).collect()
}
const ROLES: [&str; 3] = ["edit", "comment", "look"];
fn role(v: &Value) -> &str {
    v.as_str().filter(|r| ROLES.contains(r)).unwrap_or("look")
}

impl Together {
    pub fn load(file: &Path) -> Together {
        let all: Value = fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let part = |name: &str| all[name].clone();
        Together { canvases: serde_json::from_value(part("canvases")).unwrap_or_default(), offers: serde_json::from_value(part("offers")).unwrap_or_default(), ..Together::default() }
    }
    fn save(&self, file: &Path) -> Res<()> {
        fs::create_dir_all(file.parent().unwrap_or(Path::new(".")))?;
        let new = file.with_extension("new");
        fs::write(&new, serde_json::to_vec_pretty(&json!({ "canvases": self.canvases, "offers": self.offers }))?)?;
        Ok(fs::rename(new, file)?)
    }
    /// What I may do in this canvas.
    pub fn role(&self, id: &str) -> &str {
        self.canvases.get(id).map_or("edit", |c| &c.role)
    }
    pub fn place(&self, id: &str) -> Option<PathBuf> {
        self.canvases.get(id).map(|c| c.path.clone()).filter(|p| !p.as_os_str().is_empty())
    }
    fn others<'a>(&'a self, id: &str) -> impl Iterator<Item = &'a String> {
        self.canvases.get(id).into_iter().flat_map(|c| c.with.keys()).filter(|f| self.online.contains(*f))
    }
}

impl App {
    /// Goes on the line. By itself only when somebody worked together here before; otherwise when the person asks for it.
    pub fn connect(self: &Arc<App>, now: bool) {
        if self.mail.is_none() && (now || self.shares_file().exists()) {
            self.net.get_or_init(|| {
                let app = self.clone();
                let net = Net::start(move |event| {
                    app.net.wait();
                    app.heard(event)
                });
                // Octropy does not start with the computer. Whoever worked together here before is there again as soon as Design is.
                net.wake(false);
                net
            });
        }
    }
    /// Sends something to a friend; `blip` = it may get lost.
    fn post(&self, friend: &str, bytes: Vec<u8>, blip: bool) {
        match (&self.mail, self.net.get()) {
            (Some(mail), _) => mail(friend, bytes, blip),
            (_, Some(net)) if blip => net.blip(friend, bytes),
            (_, Some(net)) => net.send(friend, bytes),
            _ => {}
        }
    }
    fn keep_shares(&self, t: &Together) {
        if let Err(e) = t.save(&self.shares_file()) {
            (self.tell)(Do::Say(json!({ "notice": format!("Who shares what could not be saved: {e}") })));
        }
        (self.tell)(Do::Say(json!({ "shares": self.shares(t) })));
    }
    fn shares_file(&self) -> PathBuf {
        self.keep.join("together.json")
    }
    fn shares(&self, t: &Together) -> Value {
        let canvases: Vec<Value> = t.canvases.iter().map(|(id, c)| json!({ "id": id, "name": c.name, "path": c.path, "role": c.role, "with": c.with })).collect();
        let offers: Vec<Value> = t.offers.iter().map(|(id, o)| json!({ "id": id, "name": o.name, "role": o.role, "from": o.from })).collect();
        json!({ "canvases": canvases, "offers": offers })
    }

    /// A canvas that is open, or opened for a moment.
    fn at<T>(&self, path: &Path, f: impl FnOnce(&mut Canvas) -> Res<T>) -> Res<T> {
        let open = self.find(path);
        match open {
            Some(c) => self.with(c, f),
            None if path.exists() => {
                let mut canvas = Canvas::open(path)?;
                let out = f(&mut canvas);
                canvas.log.sync()?;
                out
            }
            None => Err("its file is gone".into()),
        }
    }

    /// After every change: sends each friend who is there what they do not have yet.
    pub fn flow(&self, canvas: &Canvas) {
        let Some(id) = canvas.id() else { return };
        let mut t = self.together.lock().unwrap();
        let now = canvas.version();
        let friends: Vec<String> = t.others(&id).cloned().collect();
        for f in friends {
            let Some(had) = t.theirs.get_mut(&(id.clone(), f.clone())) else { continue };
            if !had.includes_vv(&now) && let Ok(bytes) = canvas.since(had) {
                had.merge(&now);
                self.post(&f, message(json!({ "is": "changes", "id": id }), &bytes), false);
            }
        }
    }

    /// "Hello, we share these", to one friend. Opens what is closed for a moment, to see how far it is.
    fn hello(&self, friend: &str, only: Option<&str>) {
        let list: Vec<(String, PathBuf, String, String)> = {
            let t = self.together.lock().unwrap();
            t.canvases.iter().filter(|(id, _)| only.is_none_or(|o| o == *id)).filter_map(|(id, c)| Some((id.clone(), c.path.clone(), c.name.clone(), c.with.get(friend)?.clone()))).collect()
        };
        let canvases: Vec<Value> = list.iter().filter_map(|(id, path, name, role)| {
            // Accepted, but nothing came yet: I have nothing.
            let vv = if path.as_os_str().is_empty() { VersionVector::default() } else { self.at(path, |c| Ok(c.version())).ok()? };
            Some(json!({ "id": id, "name": name, "role": role, "vv": written(&vv) }))
        }).collect();
        if !canvases.is_empty() {
            self.post(friend, message(json!({ "is": "hello", "canvases": canvases }), &[]), false);
        }
    }

    /// Something from the network. Runs on its thread.
    pub fn heard(&self, event: Event) {
        match event {
            Event::Changed(state) => {
                let now: HashSet<String> = state.friends.iter().filter(|f| f.online).map(|f| f.id.clone()).collect();
                let new: Vec<String> = {
                    let mut t = self.together.lock().unwrap();
                    let new = now.difference(&t.online).cloned().collect();
                    t.theirs.retain(|(_, f), _| now.contains(f));
                    t.online = now;
                    new
                };
                (self.tell)(Do::Say(json!({ "people": state.json() })));
                new.iter().for_each(|f| self.hello(f, None));
            }
            Event::Gone { friend } => {
                let mut t = self.together.lock().unwrap();
                t.online.remove(&friend);
                t.theirs.retain(|(_, f), _| *f != friend);
                (self.tell)(Do::Say(json!({ "left": friend })));
            }
            Event::Blip { from, bytes } => {
                let Ok(mut said) = serde_json::from_slice::<Value>(&bytes) else { return };
                let id = said["i"].as_str().unwrap_or_default().to_string();
                let (path, rest) = {
                    let t = self.together.lock().unwrap();
                    let Some(c) = t.canvases.get(&id).filter(|c| c.with.contains_key(&from)) else { return };
                    // Two who are both my friends need not know each other: I pass it on, once.
                    (c.path.clone(), if said["via"].is_null() { t.others(&id).filter(|f| **f != from).cloned().collect() } else { vec![] })
                };
                if said["via"].is_null() {
                    said["via"] = from.clone().into();
                }
                rest.iter().for_each(|f: &String| self.post(f, said.to_string().into_bytes(), true));
                if let Some(c) = self.find(&path) {
                    (self.tell)(Do::Say(json!({ "c": c, "here": said })));
                }
            }
            Event::Came { from, bytes } => {
                if let Err(e) = self.came(&from, &bytes) {
                    eprintln!("from {from}: {e}");
                }
            }
        }
    }

    fn came(&self, from: &str, bytes: &[u8]) -> Res<()> {
        let (head, body) = read(bytes).ok_or("nonsense")?;
        let id = head["id"].as_str().unwrap_or_default().to_string();
        // Only about canvases that I share with this friend, except when they offer one.
        let mine = |t: &Together| t.canvases.get(&id).and_then(|c| Some((c.path.clone(), c.name.clone(), c.with.get(from)?.clone())));
        match head["is"].as_str().unwrap_or_default() {
            "hello" => for c in head["canvases"].as_array().into_iter().flatten().take(1000) {
                let (id, name) = (c["id"].as_str().unwrap_or_default().to_string(), c["name"].as_str().unwrap_or_default());
                if id.len() != 32 {
                    continue;
                }
                let path = {
                    let mut t = self.together.lock().unwrap();
                    match t.canvases.get_mut(&id).filter(|s| s.with.contains_key(from)) {
                        Some(s) => {
                            let (path, changed) = (s.path.clone(), s.role != role(&c["role"]));
                            // Whoever shared it with me says what I may do.
                            if changed && !path.as_os_str().is_empty() || path.as_os_str().is_empty() {
                                s.role = role(&c["role"]).into();
                                self.keep_shares(&t);
                            }
                            t.theirs.insert((id.clone(), from.into()), version(&c["vv"]));
                            path
                        }
                        None => {
                            t.offers.insert(id.clone(), Offer { name: name.chars().take(80).collect(), role: role(&c["role"]).into(), from: from.into() });
                            self.keep_shares(&t);
                            continue;
                        }
                    }
                };
                if !path.as_os_str().is_empty() {
                    self.at(&path, |canvas| { self.flow(canvas); self.fetch(&id, from, canvas); Ok(()) })?;
                }
            },
            "changes" => {
                let Some((path, name, may)) = mine(&self.together.lock().unwrap()) else { return Ok(()) };
                if path.as_os_str().is_empty() {
                    // The first time: here it becomes a file.
                    let path = free(&self.home, &format!("{name}.design"));
                    fs::create_dir_all(&self.home)?;
                    let canvas = Canvas::make(&path, body)?;
                    let mut t = self.together.lock().unwrap();
                    t.canvases.get_mut(&id).ok_or("gone")?.path = path;
                    t.theirs.insert((id.clone(), from.into()), canvas.version());
                    self.keep_shares(&t);
                    drop(t);
                    self.fetch(&id, from, &canvas);
                    return Ok(());
                }
                if may != "edit" {
                    return Ok(());
                }
                let c = self.find(&path);
                self.at(&path, |canvas| {
                    let (changed, notes) = canvas.take(body)?;
                    if let Some(theirs) = self.together.lock().unwrap().theirs.get_mut(&(id.clone(), from.to_string())) {
                        // What came they have. What I had before they may not.
                        if let Ok(meta) = loro::LoroDoc::decode_import_blob_meta(body, false) { theirs.merge(&meta.partial_end_vv) }
                    }
                    if let Some(c) = c {
                        (self.tell)(Do::Say(json!({ "c": c, "changed": changed })));
                        notes.iter().for_each(|n| (self.tell)(Do::Say(json!({ "c": c, "notice": n }))));
                    }
                    self.flow(canvas);
                    self.fetch(&id, from, canvas);
                    Ok(())
                })?;
            }
            "want" => {
                let Some((path, ..)) = mine(&self.together.lock().unwrap()) else { return Ok(()) };
                self.at(&path, |canvas| {
                    for name in head["assets"].as_array().into_iter().flatten().filter_map(|a| a.as_str()) {
                        match canvas.log.asset(name) {
                            Some((kind, bytes)) => self.post(from, message(json!({ "is": "asset", "id": id, "kind": kind }), &bytes), false),
                            None => _ = self.together.lock().unwrap().wanted.entry(name.into()).or_default().insert(from.into()),
                        }
                    }
                    Ok(())
                })?;
            }
            "asset" => {
                let Some((path, ..)) = mine(&self.together.lock().unwrap()) else { return Ok(()) };
                let (c, kind) = (self.find(&path), head["kind"].as_str().unwrap_or("application/octet-stream").to_string());
                self.at(&path, |canvas| {
                    let name = canvas.log.keep(&kind, body)?;
                    let waiting = self.together.lock().unwrap().wanted.remove(&name).unwrap_or_default();
                    waiting.iter().for_each(|f| self.post(f, message(json!({ "is": "asset", "id": id, "kind": kind }), body), false));
                    if let Some(c) = c {
                        let frames: Vec<String> = canvas.using(&name).iter().map(|f| f.to_string()).collect();
                        (self.tell)(Do::Say(json!({ "c": c, "changed": { "reload": frames, "frames": {} } })));
                    }
                    Ok(())
                })?;
            }
            // Somebody who may only comment asks whoever may change it to write the comment down.
            "ask" => {
                let Some((path, _, may)) = mine(&self.together.lock().unwrap()) else { return Ok(()) };
                let things = head["things"].as_array().ok_or("nothing")?;
                let c = self.find(&path);
                if may == "look" {
                    return Ok(());
                }
                self.at(&path, |canvas| {
                    if !canvas.only_comments(things) {
                        return Err("that is more than a comment".into());
                    }
                    let out = canvas.edit(things, from)?;
                    if let Some(c) = c { (self.tell)(Do::Say(json!({ "c": c, "changed": out["changed"] }))) }
                    self.flow(canvas);
                    Ok(())
                })?;
            }
            "stop" => {
                let mut t = self.together.lock().unwrap();
                t.offers.retain(|i, o| *i != id || o.from != from);
                if let Some(c) = t.canvases.get_mut(&id) && c.with.remove(from).is_some() && c.with.is_empty() {
                    // Alone again, it is simply mine.
                    c.role = "edit".into();
                }
                self.keep_shares(&t);
            }
            _ => {}
        }
        Ok(())
    }
    fn fetch(&self, id: &str, from: &str, canvas: &Canvas) {
        let missing = canvas.missing();
        if !missing.is_empty() {
            self.post(from, message(json!({ "is": "want", "id": id, "assets": missing }), &[]), false);
        }
    }

    /// What the page asks about people.
    pub fn people(self: &Arc<App>, what: &str, ask: &Value) -> Res<Value> {
        let text = |k: &str| ask[k].as_str().unwrap_or_default().to_string();
        let (friend, id) = (text("friend"), text("id"));
        if matches!(what, "wake" | "add" | "answer" | "remove" | "rename-me") {
            self.connect(true);
            let net = self.net.get().ok_or("no network")?;
            match what {
                "wake" => {
                    net.wake(ask["setUp"] == true);
                    self.keep_shares(&self.together.lock().unwrap());
                }
                "add" => net.add(&text("code")),
                "answer" => net.answer(&id, ask["yes"] == true),
                "rename-me" => net.rename(&text("name")),
                _ => {
                    net.remove(&friend);
                    let mut t = self.together.lock().unwrap();
                    t.canvases.values_mut().for_each(|c| drop(c.with.remove(&friend)));
                    t.offers.retain(|_, o| o.from != friend);
                    self.keep_shares(&t);
                }
            }
            return Ok(net.state().json());
        }
        match what {
            "shares" => {
                let mut out = self.shares(&self.together.lock().unwrap());
                out["people"] = self.net.get().map(|n| n.state().json()).into();
                return Ok(out);
            }
            // The canvas that is open, with this friend; or, without a role, no longer.
            "share" => {
                let c = ask["c"].as_u64().ok_or("which canvas?")? as usize;
                let (id, name, path) = self.with(c, |canvas| {
                    if canvas.id().is_none() {
                        canvas.set_id(&self.random())?;
                    }
                    // The place for comments is there from the start: who may only comment cannot make it.
                    canvas.home("comments")?;
                    Ok((canvas.id().unwrap(), canvas.name(), canvas.path.clone()))
                })?;
                let mut t = self.together.lock().unwrap();
                let shared = t.canvases.entry(id.clone()).or_insert_with(|| Shared { role: "edit".into(), ..Shared::default() });
                (shared.name, shared.path) = (name, path);
                if ask["role"].is_null() {
                    shared.with.remove(&friend);
                    t.theirs.remove(&(id.clone(), friend.clone()));
                    self.post(&friend, message(json!({ "is": "stop", "id": id }), &[]), false);
                } else {
                    shared.with.insert(friend.clone(), role(&ask["role"]).into());
                }
                self.keep_shares(&t);
                drop(t);
                self.hello(&friend, Some(&id));
            }
            "accept" => {
                let mut t = self.together.lock().unwrap();
                let Some(offer) = t.offers.remove(&id) else { return Ok(Value::Null) };
                let shared = t.canvases.entry(id.clone()).or_insert_with(|| Shared { name: offer.name, role: offer.role, ..Shared::default() });
                shared.with.insert(offer.from.clone(), "edit".into());
                self.keep_shares(&t);
                drop(t);
                self.hello(&offer.from, Some(&id));
            }
            "decline" => {
                let mut t = self.together.lock().unwrap();
                if let Some(o) = t.offers.remove(&id) {
                    self.post(&o.from, message(json!({ "is": "stop", "id": id }), &[]), false);
                }
                self.keep_shares(&t);
            }
            // Where I am and what I have in hand.
            "here" => {
                let id = self.with(ask["c"].as_u64().ok_or("which canvas?")? as usize, |canvas| Ok(canvas.id()))?;
                let Some(id) = id else { return Ok(json!(0)) };
                let mut said = ask["here"].clone();
                said["i"] = id.clone().into();
                let t = self.together.lock().unwrap();
                let bytes = said.to_string().into_bytes();
                return Ok(t.others(&id).map(|f| self.post(f, bytes.clone(), true)).count().into());
            }
            _ => return Err(format!("{what}?").into()),
        }
        Ok(Value::Null)
    }

    /// Before a change by me: whether I may. Somebody who may only comment sends the comment to who may more.
    pub fn may(&self, c: usize, things: &[Value]) -> Res<bool> {
        let Some(id) = self.with(c, |canvas| Ok(canvas.id()))? else { return Ok(true) };
        let t = self.together.lock().unwrap();
        let role = t.role(&id).to_string();
        match &*role {
            "edit" => Ok(true),
            "comment" => {
                let friends: Vec<String> = t.others(&id).cloned().collect();
                drop(t);
                if !self.with(c, |canvas| Ok(canvas.only_comments(things)))? {
                    return Err("You may only comment here.".into());
                }
                let friend = friends.first().ok_or("Nobody who can write it down is there now.")?;
                self.post(friend, message(json!({ "is": "ask", "id": id, "things": things }), &[]), false);
                Ok(false)
            }
            _ => Err("You may only look here.".into()),
        }
    }
    /// A file that was moved, renamed or copied keeps its place in the list, or gets one of its own.
    pub fn moved(&self, canvas: &Canvas) {
        let Some(id) = canvas.id() else { return };
        let mut t = self.together.lock().unwrap();
        if let Some(s) = t.canvases.get_mut(&id) && s.path != canvas.path && !s.path.exists() {
            (s.path, s.name) = (canvas.path.clone(), canvas.name());
            self.keep_shares(&t);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::{Friend, State};
    use std::sync::Mutex;

    type Mail = Arc<Mutex<Vec<(String, String, Vec<u8>, bool)>>>;
    /// Some computers that know each other, and the post between them.
    struct Room {
        apps: HashMap<&'static str, Arc<App>>,
        mail: Mail,
        said: Arc<Mutex<Vec<(String, Value)>>>,
    }
    impl Room {
        fn new(test: &str, names: &[&'static str]) -> Room {
            let (mail, said) = (Mail::default(), Arc::new(Mutex::new(vec![])));
            let apps = names.iter().map(|n| {
                let home = std::env::temp_dir().join(format!("design-{test}-{n}-{}", std::process::id()));
                let _ = fs::remove_dir_all(&home);
                let (m, s, me) = (mail.clone(), said.clone(), n.to_string());
                let mut app = App::new(None, std::time::Instant::now(), Box::new(move |what| if let Do::Say(v) = what { s.lock().unwrap().push((me.clone(), v)) }));
                let me = n.to_string();
                app.keep = home.join(".own");
                app.home = home;
                app.mail = Some(Box::new(move |to, bytes, blip| m.lock().unwrap().push((me.clone(), to.into(), bytes, blip))));
                (*n, Arc::new(app))
            }).collect();
            Room { apps, mail, said }
        }
        fn see(&self, who: &str, online: &[&str]) {
            let friends = online.iter().map(|f| Friend { id: f.to_string(), name: f.to_string(), online: true, asked: false }).collect();
            self.apps[who].heard(Event::Changed(State { octropy: "ready", me: None, friends, asks: vec![], problem: None }));
        }
        /// Brings the post until there is no more; so many letters it took.
        fn post(&self) -> usize {
            let mut n = 0;
            loop {
                let Some((from, to, bytes, blip)) = Some(self.mail.lock().unwrap()).filter(|m| !m.is_empty()).map(|mut m| m.remove(0)) else { return n };
                n += 1;
                assert!(n < 500, "it goes round and round");
                self.apps[&*to].heard(if blip { Event::Blip { from, bytes } } else { Event::Came { from, bytes } });
            }
        }
        fn ask(&self, who: &str, what: &str, ask: Value) -> Res<Value> {
            self.apps[who].act(what, ask.to_string().as_bytes(), "")
        }
        fn file(&self, who: &str, name: &str) -> usize {
            let path = self.apps[who].home.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            if !path.exists() { Canvas::open(&path).unwrap(); }
            self.ask(who, "open", json!({ "path": path })).unwrap()["c"].as_u64().unwrap() as usize
        }
        fn html(&self, who: &str, c: usize) -> Vec<String> {
            self.apps[who].with(c, |canvas| {
                let page = canvas.top("page");
                Ok(canvas.all(page, "frame").into_iter().map(|f| canvas.doc.html(f, false)).collect())
            }).unwrap()
        }
    }
    impl Drop for Room {
        fn drop(&mut self) {
            self.apps.values().for_each(|a| drop(fs::remove_dir_all(&a.home)));
        }
    }

    /// Anna shares with Ben, Ben with Carl. All three change things, also while they are apart; in the end all have everything.
    #[test]
    fn three_people_one_canvas() {
        let room = Room::new("three", &["anna", "ben", "carl"]);
        let (all, one) = (["anna", "ben", "carl"], |r: Res<Value>| r.unwrap()["made"][0].as_str().unwrap().to_string());
        room.see("anna", &["ben"]);
        room.see("ben", &["anna", "carl"]);
        room.see("carl", &["ben"]);
        let a = room.file("anna", "Plan.design");
        let page = room.ask("anna", "open", json!({ "path": room.apps["anna"].home.join("Plan.design") })).unwrap()["outline"]["pages"][0]["id"].clone();
        let picture = room.apps["anna"].act(&format!("asset/{a}"), &[9; 5000], "image/png").unwrap();
        let f = one(room.ask("anna", "edit", json!({ "c": a, "things": [["frame", page, { "name": "One" }, format!("<body><p>one</p><img src=\"{}\"></body>", picture.as_str().unwrap())]] })));
        room.ask("anna", "share", json!({ "c": a, "friend": "ben", "role": "edit" })).unwrap();
        room.post();
        let offered = room.ask("ben", "shares", json!({})).unwrap();
        let id = offered["offers"][0]["id"].clone();
        assert_eq!((offered["offers"][0]["name"].as_str(), offered["canvases"].as_array().unwrap().len()), (Some("Plan"), 0));
        room.ask("ben", "accept", json!({ "id": id })).unwrap();
        room.post();
        let b = room.file("ben", "Plan.design");
        room.ask("ben", "share", json!({ "c": b, "friend": "carl", "role": "edit" })).unwrap();
        room.post();
        room.ask("carl", "accept", json!({ "id": id })).unwrap();
        room.post();
        let c = room.file("carl", "Plan.design");
        let at = |who: &str| match who { "anna" => a, "ben" => b, _ => c };
        let same = |frames: usize| {
            let first = room.html("anna", a);
            assert_eq!(first.len(), frames);
            all.iter().for_each(|w| assert_eq!(room.html(w, at(w)), first, "{w}"));
            all.iter().for_each(|w| room.apps[*w].with(at(w), |c| { assert!(c.missing().is_empty(), "{w}"); Ok(()) }).unwrap());
        };
        same(1);
        // Live: what Carl does comes to Anna through Ben, and nothing goes round.
        room.ask("carl", "edit", json!({ "c": c, "things": [["set", f, { "name": "By Carl" }], ["add", format!("{f}#body"), null, "<b>carl</b>"]] })).unwrap();
        assert!(room.post() <= 3);
        same(1);
        assert!(room.said.lock().unwrap().iter().any(|(w, v)| w == "anna" && v["changed"]["outline"]["pages"][0]["frames"][0]["name"] == "By Carl"));
        // Undo takes back only one's own.
        room.ask("carl", "undo", json!({ "c": c })).unwrap();
        room.ask("anna", "undo", json!({ "c": a })).unwrap();
        room.ask("anna", "redo", json!({ "c": a })).unwrap();
        room.post();
        same(1);
        // Apart: Anna throws the frame away, Ben works in it and Carl makes another. Together again nothing is lost.
        all.iter().for_each(|w| room.see(w, &[]));
        room.ask("anna", "edit", json!({ "c": a, "things": [["bin", f]] })).unwrap();
        room.ask("ben", "edit", json!({ "c": b, "things": [["add", format!("{f}#body"), null, "<i>ben</i>"]] })).unwrap();
        room.ask("carl", "edit", json!({ "c": c, "things": [["frame", page, { "name": "Two" }, "<body>two</body>"]] })).unwrap();
        // Carl has it closed meanwhile.
        room.ask("carl", "close", json!({ "c": c })).unwrap();
        assert_eq!(room.post(), 0);
        room.see("carl", &["ben"]);
        room.see("ben", &["carl"]);
        room.post();
        room.see("ben", &["anna", "carl"]);
        room.see("anna", &["ben"]);
        room.post();
        let c = room.file("carl", "Plan.design");
        assert_eq!(room.html("anna", a), room.html("ben", b));
        assert_eq!(room.html("anna", a), room.html("carl", c));
        assert_eq!(room.html("anna", a).len(), 2);
        assert!(room.html("anna", a).iter().any(|h| h.contains("<i>ben</i>")));
        // Pointers go to everybody, also through somebody.
        assert_eq!(room.ask("anna", "here", json!({ "c": a, "here": { "at": [1, 2] } })).unwrap(), 1);
        room.post();
        assert!(room.said.lock().unwrap().iter().any(|(w, v)| w == "carl" && v["here"]["via"] == "anna"));
        // No longer shared: Ben keeps what he has, and hears nothing more.
        room.ask("anna", "share", json!({ "c": a, "friend": "ben", "role": null })).unwrap();
        room.post();
        room.ask("anna", "edit", json!({ "c": a, "things": [["set", f, { "name": "secret" }]] })).unwrap();
        room.ask("ben", "edit", json!({ "c": b, "things": [["set", f, { "name": "own way" }]] })).unwrap();
        assert!(room.post() <= 1);
        assert_ne!(room.apps["anna"].with(a, |c| Ok(c.outline()["pages"].clone())).unwrap(), room.apps["ben"].with(b, |c| Ok(c.outline()["pages"].clone())).unwrap());
    }

    /// Who may only look changes nothing, also not with an app that lies. Who may comment, comments. Strangers get nowhere.
    #[test]
    fn only_what_they_may() {
        let room = Room::new("may", &["anna", "ben", "eve"]);
        room.see("anna", &["ben", "eve"]);
        room.see("ben", &["anna"]);
        room.see("eve", &["anna"]);
        let a = room.file("anna", "A.design");
        room.ask("anna", "share", json!({ "c": a, "friend": "ben", "role": "look" })).unwrap();
        room.post();
        let id = room.ask("ben", "shares", json!({})).unwrap()["offers"][0]["id"].clone();
        room.ask("ben", "accept", json!({ "id": id })).unwrap();
        room.post();
        let b = room.file("ben", "A.design");
        let page = room.apps["ben"].with(b, |c| Ok(c.top("page").to_string())).unwrap();
        let frame = json!(["frame", page, { "name": "no" }, "<body></body>"]);
        assert!(room.ask("ben", "edit", json!({ "c": b, "things": [frame] })).is_err());
        // Around the lock: it stays in his own copy.
        room.apps["ben"].with(b, |c| c.edit(&[frame.clone()], "me")).unwrap();
        room.post();
        assert_eq!(room.html("anna", a).len(), 0);
        // May comment.
        room.ask("anna", "share", json!({ "c": a, "friend": "ben", "role": "comment" })).unwrap();
        room.post();
        let comments = room.apps["anna"].with(a, |c| c.home("comments")).unwrap().to_string();
        room.post();
        assert!(room.ask("ben", "edit", json!({ "c": b, "things": [frame] })).is_err());
        room.ask("ben", "edit", json!({ "c": b, "things": [["part", comments, "comment", { "text": "Nice" }]] })).unwrap();
        room.post();
        assert_eq!(room.apps["anna"].with(a, |c| Ok(c.comments())).unwrap()[0]["text"], "Nice");
        // Eve knows the name of the canvas, and says all kinds of things.
        for m in [json!({ "is": "want", "id": id, "assets": ["x"] }), json!({ "is": "hello", "canvases": [{ "id": id, "name": "A", "role": "edit", "vv": "" }] }), json!({ "is": "ask", "id": id, "things": [frame] }), json!({ "is": "asset", "id": id, "kind": "x" }), json!({ "is": "changes", "id": id }), json!(7)] {
            room.apps["anna"].heard(Event::Came { from: "eve".into(), bytes: message(m, &[1, 2, 3]) });
        }
        for bytes in [vec![], vec![255; 9], vec![9, 0, 0, 0, 1]] {
            room.apps["anna"].heard(Event::Came { from: "ben".into(), bytes });
        }
        assert!(room.mail.lock().unwrap().iter().all(|(_, to, ..)| to != "eve"));
        assert_eq!(room.html("anna", a).len(), 0);
        assert_eq!(room.ask("anna", "shares", json!({})).unwrap()["offers"][0]["from"], "eve");
    }
}
