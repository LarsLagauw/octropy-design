//! Together: the people you design with, and bytes straight from computer to computer. Octropy does the connecting; it is a program of
//! its own, and this file talks to it over its two local sockets. What the bytes mean is not decided here. See docs/together.md.
use crate::canvas::{base64, to_base64};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
#[cfg(unix)]
use std::os::unix::net::UnixStream as Pipe;
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    io::{self, Read, Write},
    net::Shutdown,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc, Mutex,
        mpsc::{Receiver, RecvTimeoutError, Sender, channel},
    },
    thread,
    time::{Duration, Instant},
};
#[cfg(windows)]
use windows::Pipe;

const APP: &str = "com.octropy.port.design";
/// What two copies of Design speak with each other.
const CANVAS: &str = "octropy-design/1";
/// Octropy's own, for asking to be added. It takes the question in even when Design is closed.
const BELL: &str = "synomy/bell/1";
/// From this version on every app has an address of its own, so that it can be found beside the others.
const OLDEST: [u32; 3] = [0, 1, 35];
/// Every app has its own codes, and they look the same. With another start, a code of another app is refused instead of leading nowhere.
const CODE: &str = "DESIGN1-";
/// The largest message.
pub const MOST: usize = 64 << 20;
const CHUNK: usize = 64 << 10;
/// How much may be under way on one stream before the other side has taken it in, and in what steps that is reported.
const ROOM: usize = 4_194_306;
const STEP: usize = 256 << 10;

const SOON: Duration = Duration::from_secs(2);
const LATE: Duration = Duration::from_secs(300);

#[derive(Debug)]
pub enum Event {
    Changed(State),
    Came { from: String, bytes: Vec<u8> },
    Blip { from: String, bytes: Vec<u8> },
    /// The line broke. What was sent over it may not have arrived.
    Gone { friend: String },
}

#[derive(Clone, Debug, PartialEq)]
pub struct State {
    /// `missing`: not installed. `off`: not running, `wake` starts it. `starting`. `ready`. `old`: too old to work with.
    pub octropy: &'static str,
    /// Nobody, until `wake` was called once on this computer.
    pub me: Option<Me>,
    pub friends: Vec<Friend>,
    /// Who wants to be added.
    pub asks: Vec<Ask>,
    pub problem: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Me {
    pub id: String,
    pub name: String,
    pub code: String,
}

/// `online`: they have Design open and the line is there. `asked`: they have not said yes yet.
#[derive(Clone, Debug, PartialEq)]
pub struct Friend {
    pub id: String,
    pub name: String,
    pub online: bool,
    pub asked: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Ask {
    pub id: String,
    pub name: String,
}

impl State {
    pub fn json(&self) -> Value {
        let friend = |f: &Friend| json!({ "id": f.id, "name": f.name, "online": f.online, "asked": f.asked });
        json!({
            "octropy": self.octropy, "problem": self.problem,
            "me": self.me.as_ref().map(|m| json!({ "id": m.id, "name": m.name, "code": m.code })),
            "friends": self.friends.iter().map(friend).collect::<Vec<_>>(),
            "asks": self.asks.iter().map(|a| json!({ "id": a.id, "name": a.name })).collect::<Vec<_>>(),
        })
    }
}

/// A handle; copies are cheap. Nothing here waits for anything.
#[derive(Clone)]
pub struct Net {
    tell: Sender<In>,
    state: Arc<Mutex<State>>,
}

enum In {
    Wake(bool),
    Add(String),
    Answer(String, bool),
    Remove(String),
    Rename(String),
    Send(String, Vec<u8>),
    Blip(String, Vec<u8>),
    /// From Octropy: kind, lane, bytes. The first number says since which start of it.
    Got(u64, u8, u32, Vec<u8>),
    Lost(u64),
}

impl Net {
    /// Comes back at once. `on` is called from one thread, one event at a time, and may call anything here.
    /// `DESIGN_OCTROPY` names another folder than Octropy's own, for tests.
    pub fn start(on: impl Fn(Event) + Send + Sync + 'static) -> Net {
        Net::start_at(std::env::var_os("DESIGN_OCTROPY").map_or_else(home, PathBuf::from), on)
    }
    fn start_at(data: PathBuf, on: impl Fn(Event) + Send + Sync + 'static) -> Net {
        let (net, mut hub, told) = Net::parts(data, on);
        thread::spawn(move || hub.live(told));
        net
    }
    fn parts(data: PathBuf, on: impl Fn(Event) + Send + Sync + 'static) -> (Net, Hub, Receiver<In>) {
        let (tell, told) = channel();
        let state = Arc::new(Mutex::new(State { octropy: "missing", me: None, friends: vec![], asks: vec![], problem: None }));
        let net = Net { tell: tell.clone(), state: state.clone() };
        let name = std::env::var(if cfg!(windows) { "USERNAME" } else { "USER" }).unwrap_or_default();
        let hub = Hub {
            on: Box::new(on), tell, state, data, line: None, run: 0, retry: Instant::now(), wait: Duration::ZERO, octropy: "missing", woken: None,
            wanted: false, id: String::new(), code: String::new(), profile: json!({ "display_name": name }), people: BTreeMap::new(),
            asks: vec![], problem: None, links: HashMap::new(), early: HashMap::new(), waiting: HashMap::new(), last: 2,
        };
        (net, hub, told)
    }
    pub fn state(&self) -> State { self.state.lock().unwrap().clone() }
    /// The person wants to work together: starts Octropy if it is not running, makes their code the first time, and looks who is there now.
    /// Before the first time nobody hears of them.
    /// With `set_up`, the Octropy that came with Design may be put on this computer: only after somebody said yes to that.
    pub fn wake(&self, set_up: bool) { self.tell(In::Wake(set_up)) }
    /// Asks somebody to be added, by their code, and goes on trying until that reached them.
    pub fn add(&self, code: &str) { self.tell(In::Add(code.into())) }
    pub fn answer(&self, ask: &str, yes: bool) { self.tell(In::Answer(ask.into(), yes)) }
    pub fn remove(&self, friend: &str) { self.tell(In::Remove(friend.into())) }
    pub fn rename(&self, name: &str) { self.tell(In::Rename(name.into())) }
    /// In order and whole, up to `MOST` bytes. Calls them first if there is no line; `Gone` if that fails.
    pub fn send(&self, friend: &str, bytes: Vec<u8>) { self.tell(In::Send(friend.into(), bytes)) }
    /// At most about 1,100 bytes, only to who is online, and it may get lost: for pointers.
    pub fn blip(&self, friend: &str, bytes: Vec<u8>) { self.tell(In::Blip(friend.into(), bytes)) }
    fn tell(&self, what: In) { let _ = self.tell.send(what); }
}

/// The one thread that knows everything. Two others only read what Octropy says and pass it on.
struct Hub {
    on: Box<dyn Fn(Event) + Send>,
    tell: Sender<In>,
    state: Arc<Mutex<State>>,
    data: PathBuf,
    /// The socket for requests, and the one for what has to be quick: streams and blips.
    line: Option<[Pipe; 2]>,
    run: u64,
    retry: Instant,
    wait: Duration,
    octropy: &'static str,
    woken: Option<Instant>,
    wanted: bool,
    id: String,
    code: String,
    profile: Value,
    people: BTreeMap<String, Person>,
    asks: Vec<Ask>,
    problem: Option<String>,
    links: HashMap<u32, Link>,
    /// The two sockets are read apart, so the first bytes of a stream can be here before the word that there is a stream.
    early: HashMap<u32, Vec<u8>>,
    /// Requests whose answer matters, by number.
    waiting: HashMap<u64, Wait>,
    last: u64,
}

struct Person {
    name: String,
    asked: bool,
    /// Our question reached them.
    arrived: bool,
    /// When to call them, and how long to wait after the next time that fails.
    due: Instant,
    wait: Duration,
    busy: bool,
    queue: Vec<Vec<u8>>,
}

enum Wait {
    Register,
    Knock(String),
    /// Who, whether to their bell, and the first thing to say.
    Call(String, bool, Vec<u8>),
    Stream(u32),
}

/// A connection with one stream on it, both ways. A message is its length in four bytes and then itself.
struct Link {
    friend: String,
    bell: bool,
    ours: bool,
    since: Instant,
    lane: Option<u32>,
    /// They said who they are, so it is really Design at the other end.
    up: bool,
    out: VecDeque<Vec<u8>>,
    /// How much of the first of those is gone already.
    at: usize,
    room: usize,
    buf: VecDeque<u8>,
    owed: usize,
}

impl Link {
    fn push(&mut self, message: Vec<u8>) {
        self.out.extend([(message.len() as u32).to_be_bytes().into(), message]);
    }
}

const CTL: u8 = 1;
const BYTES: u8 = 3;
const BLIP: u8 = 4;
const CREDIT: u8 = 5;
const END: u8 = 6;

impl Hub {
    fn live(&mut self, told: Receiver<In>) {
        loop {
            let next = if self.line.is_some() { self.calls() } else { Some(self.retry) };
            let got = match next {
                Some(at) => told.recv_timeout(at.saturating_duration_since(Instant::now())),
                None => told.recv().map_err(|_| RecvTimeoutError::Disconnected),
            };
            match got {
                Ok(In::Got(run, ..) | In::Lost(run)) if run != self.run => {}
                Ok(what) => self.take(what),
                Err(RecvTimeoutError::Timeout) if self.line.is_none() => self.attach(),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
    }

    fn take(&mut self, what: In) {
        match what {
            In::Got(_, CTL, _, body) => self.heard(serde_json::from_slice(&body).unwrap_or_default()),
            In::Got(_, BYTES, lane, body) => return self.bytes(lane, body),
            In::Got(_, BLIP, cid, bytes) => {
                if let Some(link) = self.links.get(&cid).filter(|l| l.up) {
                    (self.on)(Event::Blip { from: link.friend.clone(), bytes });
                }
                return;
            }
            In::Got(_, CREDIT, lane, body) => {
                if let (Some(cid), Ok(n)) = (self.on_lane(lane), body.try_into().map(u32::from_be_bytes)) {
                    self.links.get_mut(&cid).unwrap().room += n as usize;
                    self.pump(cid);
                }
                return;
            }
            In::Got(_, END, lane, _) => {
                self.early.remove(&lane);
                self.on_lane(lane).into_iter().for_each(|cid| self.hang_up(cid));
            }
            In::Got(..) => {}
            In::Lost(_) => self.lost(),
            In::Send(friend, bytes) => return self.send(&friend, bytes),
            In::Blip(friend, bytes) => {
                if let Some(cid) = self.with(&friend).filter(|cid| self.links[cid].up && bytes.len() < 1500) {
                    self.put(1, BLIP, cid, &bytes);
                }
                return;
            }
            In::Wake(set_up) => {
                (self.wanted, self.problem) = (true, None);
                self.people.values_mut().for_each(|p| (p.due, p.wait) = (Instant::now(), Duration::ZERO));
                if self.line.is_some() {
                    self.know_me();
                } else {
                    self.wait = Duration::ZERO;
                    self.attach();
                    if let Some(from) = brought().filter(|_| self.data == home() && (self.octropy == "off" || self.octropy == "brought" && set_up)) {
                        if let Err(e) = install(&self.data, &from) {
                            self.problem = Some(format!("Octropy could not be put on this computer: {e}"));
                        } else if self.octropy == "brought" {
                            self.octropy = "off";
                        }
                    }
                    if self.octropy == "off" && self.data == home() && self.launch() {
                        (self.octropy, self.woken) = ("starting", Some(Instant::now()));
                    }
                }
            }
            In::Add(code) => {
                self.problem = None;
                match read_code(&code) {
                    None => self.problem = Some(format!("That is not a code of Octropy Design. Those begin with {CODE}.")),
                    Some((id, _)) if id == self.id => self.problem = Some("That is your own code.".into()),
                    Some((id, _)) if self.asks.iter().any(|a| a.id == id) => self.answer(&id, true),
                    Some((id, friend)) => match self.people.get_mut(&id) {
                        // Once more: also to somebody who may have said no.
                        Some(p) => (p.arrived, p.due) = (false, Instant::now()),
                        None => self.ask(json!({ "t": "people.friends.upsert", "friend": friend })),
                    },
                }
            }
            In::Answer(id, yes) => self.answer(&id, yes),
            In::Remove(id) => self.ask(json!({ "t": "people.friends.remove", "friendId": id })),
            In::Rename(name) => {
                self.profile["display_name"] = clean(&name).into();
                if !self.id.is_empty() {
                    self.ask(json!({ "t": "people.profile.set", "profile": self.profile }));
                    self.ask(json!({ "t": "people.code.mine" }));
                }
            }
        }
        self.show();
    }

    /// Tells what changed, if anything did.
    fn show(&mut self) {
        let friend = |(id, p): (&String, &Person)| {
            let online = self.with(id).is_some_and(|cid| self.links[&cid].up);
            Friend { id: id.clone(), name: p.name.clone(), online, asked: p.asked }
        };
        let me = || Me { id: self.id.clone(), name: self.name(), code: self.code.clone() };
        let new = State {
            octropy: self.octropy, me: (!self.code.is_empty()).then(me), friends: self.people.iter().map(friend).collect(),
            asks: self.asks.clone(), problem: self.problem.clone(),
        };
        if std::mem::replace(&mut *self.state.lock().unwrap(), new.clone()) != new {
            (self.on)(Event::Changed(new));
        }
    }

    fn name(&self) -> String {
        self.profile["display_name"].as_str().unwrap_or_default().into()
    }

    // Octropy itself: finding it, starting it, losing it.

    /// Without Octropy this is one small file that is not there, looked at ever less often, down to once a minute.
    fn attach(&mut self) {
        self.octropy = match open(&json_file(&self.data.join("run/ready.json"))) {
            Ok((line, version)) if version >= OLDEST => {
                self.run += 1;
                for pipe in line.iter().flat_map(Pipe::try_clone) {
                    let (mut pipe, run, tell) = (pipe, self.run, self.tell.clone());
                    thread::spawn(move || {
                        while let Ok((kind, lane, body)) = read(&mut pipe) {
                            let _ = tell.send(In::Got(run, kind, lane, body));
                        }
                        let _ = tell.send(In::Lost(run));
                    });
                }
                self.line = Some(line);
                let register = json!({
                    "t": "app.register", "appId": APP, "developer": "com.octropy.port", "container": "design", "displayName": "Octropy Design",
                    "appVersion": env!("CARGO_PKG_VERSION"), "bundlePath": std::env::current_exe().unwrap_or_default(), "alpns": [CANVAS, BELL],
                });
                self.ask_for(register, Wait::Register);
                "ready"
            }
            Ok(_) => "old",
            Err(e) if e.kind() == io::ErrorKind::Unsupported => "old",
            Err(_) if self.woken.is_some_and(|w| w.elapsed() < SOON * 10) => "starting",
            Err(_) if installed(&self.data).is_some() => "off",
            Err(_) if brought().is_some() => "brought",
            Err(_) => "missing",
        };
        self.wait = (self.wait * 2).clamp(Duration::from_millis(250), Duration::from_secs(60));
        self.retry = Instant::now() + self.wait;
        self.show();
    }

    fn launch(&self) -> bool {
        let Some(program) = installed(&self.data) else { return false };
        let mut start = Command::new(&program);
        if cfg!(target_os = "macos") {
            // By the system, so that it belongs to nobody and stays when Design quits.
            start = Command::new("/usr/bin/open");
            start.args(["-g", "-n", "-a"]).arg(&program).arg("--args");
        }
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut start, 0x0800_0008); // Without a console.
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut start, 0);
        start.args(["--daemon", "--data"]).arg(&self.data);
        // `open` is done at once and is waited for; elsewhere it is Octropy itself.
        if cfg!(target_os = "macos") { start.status().is_ok_and(|s| s.success()) } else { start.spawn().is_ok() }
    }

    /// Octropy stopped, perhaps only to start again as a newer one. All lines are gone with it.
    fn lost(&mut self) {
        self.line.take().iter().flatten().for_each(|pipe| drop(pipe.shutdown(Shutdown::Both)));
        self.run += 1;
        (self.octropy, self.woken) = ("starting", Some(Instant::now()));
        (self.retry, self.wait) = (Instant::now(), Duration::ZERO);
        Vec::from_iter(self.links.keys().copied()).into_iter().for_each(|cid| self.hang_up(cid));
        Vec::from_iter(self.people.keys().cloned()).iter().for_each(|id| self.missed(id));
        self.people.values_mut().for_each(|p| (p.due, p.wait) = (Instant::now(), Duration::ZERO));
        self.waiting.clear();
        self.early.clear();
    }

    /// Writes one piece to Octropy. If that fails the reading side notices too, and says so.
    fn put(&self, socket: usize, kind: u8, lane: u32, body: &[u8]) {
        if let Some(line) = &self.line && write(&line[socket], kind, lane, body).is_err() {
            let _ = line[socket].shutdown(Shutdown::Both);
        }
    }
    fn ask(&mut self, mut what: Value) {
        self.last += 1;
        what["id"] = self.last.into();
        self.put(0, CTL, 0, what.to_string().as_bytes());
    }
    fn ask_for(&mut self, what: Value, wait: Wait) {
        self.waiting.insert(self.last + 1, wait);
        self.ask(what);
    }

    /// Gives the person's name and keys, and makes them if there are none yet.
    fn know_me(&mut self) {
        // Octropy 0.1.35 lets others reach the first app on a computer only by what was claimed with this, and each claim takes the place of
        // the one before it, whoever made that. So all that the apps here registered is claimed again, ours and theirs.
        let apps = json_file(&self.data.join("state/registry.json"));
        let each = apps["apps"].as_array().into_iter().flatten().flat_map(|a| [&a["alpns"], &a["callAlpns"]]);
        let all: Vec<&Value> = each.filter_map(Value::as_array).flatten().collect();
        if !all.is_empty() {
            self.ask(json!({ "t": "alpns.claim", "alpns": all }));
        }
        self.ask(json!({ "t": "people.init", "profile": self.profile }));
    }

    fn heard(&mut self, v: Value) {
        let wait = v["id"].as_u64().and_then(|id| self.waiting.remove(&id));
        let [cid, lane] = ["cid", "lane"].map(|k| v[k].as_u64().unwrap_or(0) as u32);
        match (v["t"].as_str().unwrap_or_default(), wait) {
            ("app.registered", _) if self.wanted || v["hasIdentity"] == true => self.know_me(),
            ("people.state", _) => {
                self.id = v["device"]["id"].as_str().unwrap_or_default().into();
                self.changed(&v, true);
                self.ask(json!({ "t": "people.code.mine" }));
                self.ask(json!({ "t": "app.ready" }));
            }
            ("people.changed", _) => self.changed(&v, false),
            ("people.code.is", _) => self.code = v["code"].as_str().unwrap_or_default().replacen("SYN1-", CODE, 1),
            ("people.knock.signed", Some(Wait::Knock(friend))) => {
                self.call(friend, true, json!({ "t": "knock", "knock": v["knock"] }).to_string().into());
            }
            ("conn.opened", Some(Wait::Call(friend, bell, first))) => {
                if self.joined(cid, friend, bell, true, first) {
                    self.ask_for(json!({ "t": "stream.open", "cid": cid, "uni": false }), Wait::Stream(cid));
                }
            }
            ("stream.opened", Some(Wait::Stream(cid))) => self.streams(cid, lane),
            // Octropy lets everybody through who has the address. Here it stops, unless they are on the list.
            ("conn.in", _) => match v["from"].as_str().filter(|_| v["alpn"] == CANVAS) {
                Some(from) => _ = self.joined(cid, from.into(), false, false, self.name().into()),
                None => self.close(cid),
            },
            // One stream, opened by who called. Anything else is not Design.
            ("stream.in", _) => match self.links.get(&cid) {
                Some(l) if !l.ours && l.lane.is_none() && v["uni"] == false => self.streams(cid, lane),
                _ => self.hang_up(cid),
            },
            ("conn.closed", _) => self.hang_up(cid),
            ("error" | "conn.failed", Some(wait)) => match wait {
                Wait::Register => self.problem = Some(format!("Octropy does not let Design in: {}", v["detail"].as_str().unwrap_or("it does not say why"))),
                Wait::Knock(friend) | Wait::Call(friend, ..) => self.missed(&friend),
                Wait::Stream(cid) => self.hang_up(cid),
            },
            _ => {}
        }
    }

    // People.

    /// The people as Octropy has them. `all`: what is not mentioned is empty, not unchanged.
    fn changed(&mut self, v: &Value, all: bool) {
        if v["profile"].is_object() {
            self.profile = v["profile"].clone();
        }
        let list = |key: &str| (all || v[key].is_array()).then(|| v[key].as_array().into_iter().flatten());
        if let Some(friends) = list("friends") {
            let mut before = std::mem::take(&mut self.people);
            for f in friends {
                let new = || Person { name: String::new(), asked: false, arrived: false, due: Instant::now(), wait: Duration::ZERO, busy: false, queue: vec![] };
                let Some(id) = f["id"].as_str() else { continue };
                let mut p = before.remove(id).unwrap_or_else(new);
                (p.name, p.asked, p.arrived) = (clean(f["name"].as_str().unwrap_or_default()), f["requested"] == true, f["request_arrived"] == true);
                self.people.insert(id.into(), p);
            }
            let removed = Vec::from_iter(self.links.iter().filter(|(_, l)| !self.people.contains_key(&l.friend)).map(|(cid, _)| *cid));
            removed.into_iter().for_each(|cid| self.hang_up(cid));
        }
        if let Some(knocks) = list("pendingKnocks") {
            let who = |k: &Value| {
                let key = base64(k["card"]["sign"].as_str()?)?;
                Some(Ask { id: id_of(&key), name: clean(k["card"]["name"].as_str().unwrap_or_default()) })
            };
            // Newest first, and not all of them: anybody can ask.
            let (known, asks): (Vec<Ask>, _) = knocks.rev().filter_map(who).take(100).partition(|a| self.people.contains_key(&a.id));
            self.asks = asks;
            // Those are on our list already, so there is nothing left to decide.
            known.iter().for_each(|a| self.answer(&a.id, true));
        }
    }

    /// Who is told yes hears it from our call, which comes at once or when both have Design open.
    fn answer(&mut self, id: &str, yes: bool) {
        self.ask(json!({ "t": "people.knock.resolve", "knockId": id, "accept": yes }));
    }

    fn call(&mut self, friend: String, bell: bool, first: Vec<u8>) {
        let alpn = if bell { BELL } else { CANVAS };
        self.ask_for(json!({ "t": "conn.open", "alpn": alpn, "to": friend }), Wait::Call(friend, bell, first));
    }

    /// Calls everybody it is time to call, and says when to look again. Who does not answer is called ever less often: when they open
    /// Design, they call us.
    fn calls(&mut self) -> Option<Instant> {
        loop {
            let free = self.people.iter_mut().filter(|(id, p)| !p.busy && !self.links.values().any(|l| l.friend == **id));
            let (id, p) = free.min_by_key(|(_, p)| p.due)?;
            if p.due > Instant::now() {
                return Some(p.due);
            }
            p.busy = true;
            let id = id.clone();
            if p.asked && !p.arrived {
                self.ask_for(json!({ "t": "people.knock.sign", "to": id, "body": { "kind": "request" } }), Wait::Knock(id));
            } else {
                self.call(id, false, self.name().into());
            }
        }
    }

    fn missed(&mut self, friend: &str) {
        let Some(p) = self.people.get_mut(friend) else { return };
        p.busy = false;
        p.wait = (p.wait * 2).clamp(SOON * 2, LATE);
        p.due = Instant::now() + p.wait;
        if !std::mem::take(&mut p.queue).is_empty() {
            (self.on)(Event::Gone { friend: friend.into() });
        }
    }

    // Lines.

    /// The line with a friend, up or on its way.
    fn with(&self, friend: &str) -> Option<u32> {
        self.links.iter().find(|(_, l)| !l.bell && l.friend == friend).map(|(cid, _)| *cid)
    }
    fn on_lane(&self, lane: u32) -> Option<u32> {
        self.links.iter().find(|(_, l)| l.lane == Some(lane)).map(|(cid, _)| *cid)
    }
    fn close(&mut self, cid: u32) {
        self.ask(json!({ "t": "conn.close", "cid": cid, "code": 0 }));
    }

    /// There is a connection. With each friend there is one: a newer one means that they lost the older.
    fn joined(&mut self, cid: u32, friend: String, bell: bool, ours: bool, first: Vec<u8>) -> bool {
        let old = self.with(&friend).filter(|_| !bell);
        // Unless both called at the same moment. Then both sides keep the call of the smaller id.
        let crossed = |l: &Link| l.ours != ours && l.since.elapsed() < SOON * 5 && l.ours == (self.id < friend);
        let keep = old.is_some_and(|old| crossed(&self.links[&old]));
        let known = self.people.get_mut(&friend).map(|p| p.busy &= !ours).is_some();
        if keep || !known {
            self.close(cid);
            return false;
        }
        old.into_iter().for_each(|old| self.hang_up(old));
        let mut link = Link { friend, bell, ours, since: Instant::now(), lane: None, up: false, out: [].into(), at: 0, room: ROOM, buf: [].into(), owed: 0 };
        link.push(first);
        self.links.insert(cid, link);
        true
    }

    fn streams(&mut self, cid: u32, lane: u32) {
        let Some(link) = self.links.get_mut(&cid) else { return };
        link.lane = Some(lane);
        self.pump(cid);
        if let Some(bytes) = self.early.remove(&lane) {
            self.bytes(lane, bytes);
        }
    }

    /// Sends as much as there is room for.
    fn pump(&mut self, cid: u32) {
        let Some(mut link) = self.links.remove(&cid) else { return };
        while let (Some(lane), Some(part), true) = (link.lane, link.out.front(), link.room > 0) {
            let n = CHUNK.min(link.room).min(part.len() - link.at);
            self.put(1, BYTES, lane, &part[link.at..link.at + n]);
            (link.room, link.at) = (link.room - n, link.at + n);
            if link.at == part.len() {
                (_, link.at) = (link.out.pop_front(), 0);
            }
        }
        self.links.insert(cid, link);
    }

    fn send(&mut self, friend: &str, bytes: Vec<u8>) {
        if bytes.len() > MOST {
            self.problem = Some("That is too much to send at once: 64 MB is the most.".into());
            self.show();
        } else if let Some(cid) = self.with(friend).filter(|cid| self.links[cid].up) {
            self.links.get_mut(&cid).unwrap().push(bytes);
            self.pump(cid);
        } else if let Some(p) = self.people.get_mut(friend).filter(|_| self.line.is_some()) {
            p.queue.push(bytes);
            p.due = Instant::now();
        } else {
            (self.on)(Event::Gone { friend: friend.into() });
        }
    }

    fn bytes(&mut self, lane: u32, data: Vec<u8>) {
        let Some(cid) = self.on_lane(lane) else { return self.early.entry(lane).or_default().extend(data) };
        let link = self.links.get_mut(&cid).unwrap();
        link.owed += data.len();
        link.buf.extend(data);
        while let Some(link) = self.links.get_mut(&cid) {
            let Ok(head) = Vec::from_iter(link.buf.iter().take(4).copied()).try_into() else { break };
            let len = u32::from_be_bytes(head) as usize;
            // The first says who is there and is short.
            if len > if link.up { MOST } else { CHUNK } {
                return self.hang_up(cid);
            }
            if link.buf.len() < 4 + len {
                link.buf.reserve_exact(4 + len - link.buf.len());
                break;
            }
            let bytes = link.buf.drain(..4 + len).skip(4).collect();
            link.buf.shrink_to(STEP); // After a large message it is large.
            if link.up {
                (self.on)(Event::Came { from: link.friend.clone(), bytes });
            } else {
                self.first(cid, bytes);
            }
        }
        // Only what has been dealt with makes room for more, so a flood waits at the other end and not here.
        if let Some(link) = self.links.get_mut(&cid) && link.owed >= STEP {
            let owed = std::mem::take(&mut link.owed) as u32;
            self.put(1, CREDIT, lane, &owed.to_be_bytes());
        }
    }

    /// The first message on a line: the name of the friend, or what their Octropy says to our question.
    fn first(&mut self, cid: u32, bytes: Vec<u8>) {
        let link = self.links.get_mut(&cid).unwrap();
        let (friend, name) = (link.friend.clone(), clean(&String::from_utf8_lossy(&bytes)));
        let Some(p) = self.people.get_mut(&friend) else { return self.hang_up(cid) };
        let mut patch = json!({});
        if link.bell {
            if serde_json::from_slice::<Value>(&bytes).is_ok_and(|v| v["ok"] == true) {
                p.arrived = true;
                patch["request_arrived"] = true.into();
            }
        } else {
            link.up = true;
            p.queue.drain(..).for_each(|bytes| link.push(bytes));
            // They would not be here if they had not said yes.
            if std::mem::take(&mut p.asked) {
                patch["requested"] = false.into();
            }
            if p.name != name && !name.is_empty() {
                p.name = name.clone();
                patch["name"] = name.into();
            }
        }
        if patch != json!({}) {
            self.ask(json!({ "t": "people.friends.patch", "friendId": friend, "patch": patch }));
        }
        if self.links[&cid].bell { self.hang_up(cid) } else { self.pump(cid) }
        self.show();
    }

    /// The connection is over, whoever ended it.
    fn hang_up(&mut self, cid: u32) {
        self.close(cid);
        let Some(link) = self.links.remove(&cid) else { return };
        if !link.up {
            return self.missed(&link.friend);
        }
        if let Some(p) = self.people.get_mut(&link.friend) {
            // The two sides do not call back at the same moment.
            (p.due, p.wait) = (Instant::now() + if self.id < link.friend { SOON } else { SOON * 2 }, Duration::ZERO);
        }
        (self.on)(Event::Gone { friend: link.friend });
    }
}

/// Where Octropy keeps its things for this person.
fn home() -> PathBuf {
    let at = |name: &str| std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from);
    if cfg!(windows) {
        at("LOCALAPPDATA").unwrap_or_default().join("Octropy")
    } else if cfg!(target_os = "macos") {
        at("HOME").unwrap_or_default().join("Library/Application Support/Octropy")
    } else {
        at("XDG_DATA_HOME").unwrap_or_else(|| at("HOME").unwrap_or_default().join(".local/share")).join("octropy")
    }
}

const NODE: &str = if cfg!(target_os = "macos") { "Octropy.app" } else if cfg!(windows) { "octropy-node.exe" } else { "octropy-node" };

fn installed(data: &Path) -> Option<PathBuf> {
    let node = data.join("node");
    let newest = std::fs::read_to_string(node.join("current.txt")).unwrap_or_default();
    [newest.trim(), NODE].into_iter().filter(|n| !n.is_empty()).map(|n| node.join(n)).find(|p| p.exists())
}

/// The Octropy that came in the same installer, unchanged, with a `version.json` beside it. There is none in a build of your own.
fn brought() -> Option<PathBuf> {
    let program = std::env::current_exe().and_then(std::fs::canonicalize).ok()?;
    let beside = if cfg!(target_os = "macos") { "../Resources/octropy" } else if cfg!(windows) { "octropy" } else { "../lib/octropy-design/octropy" };
    Some(program.parent()?.join(beside)).filter(|from| from.join(NODE).exists())
}

/// Puts it where all apps of this person share one, unless there is one that is as new. Apps take turns with `install.lock`.
/// One that is in use can be moved aside but not always thrown away; the next time does that.
fn install(data: &Path, from: &Path) -> io::Result<()> {
    use std::fs::{File, create_dir_all, read, remove_dir_all, remove_file, rename, write};
    let version = |dir: &Path| numbers(&json_file(&dir.join("version.json"))["version"]);
    let clear = |path: &Path| if path.is_dir() { remove_dir_all(path) } else { remove_file(path) };
    let node = data.join("node");
    create_dir_all(&node)?;
    let turn = File::options().create(true).truncate(false).write(true).open(node.join("install.lock"))?;
    turn.lock()?;
    if installed(data).is_some() && version(&node) >= version(from) {
        return Ok(());
    }
    let (new, place) = (node.join("coming"), node.join(NODE));
    let old = node.join(if cfg!(windows) { "octropy-node.prev.exe" } else { "going" });
    let _ = clear(&new);
    copy(&from.join(NODE), &new)?;
    let _ = clear(&old);
    let _ = rename(&place, &old);
    if let Err(e) = rename(&new, &place) {
        let _ = rename(&old, &place);
        return Err(e);
    }
    let _ = clear(&old);
    write(node.join("version.json"), read(from.join("version.json"))?)?;
    if node.join("current.txt").exists() { write(node.join("current.txt"), NODE)? }
    Ok(())
}

/// Files and folders, with who may run them, and nothing else that hangs on them.
fn copy(from: &Path, to: &Path) -> io::Result<()> {
    if from.is_dir() {
        std::fs::create_dir_all(to)?;
        return std::fs::read_dir(from)?.try_for_each(|e| e.and_then(|e| copy(&e.path(), &to.join(e.file_name()))));
    }
    std::fs::write(to, std::fs::read(from)?)?;
    std::fs::set_permissions(to, std::fs::metadata(from)?.permissions())
}

/// "0.1.35" as three numbers; what is not there counts as nought.
fn numbers(version: &Value) -> [u32; 3] {
    let mut parts = version.as_str().unwrap_or_default().split('.').map(|n| n.parse().unwrap_or(0));
    [(); 3].map(|()| parts.next().unwrap_or(0))
}

/// Nothing, if there is no such file or something else is in it.
fn json_file(path: &Path) -> Value {
    std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

/// Both sockets, each with its greeting. The second says which first one it belongs to. Octropy knows us by the user we run as.
fn open(ready: &Value) -> io::Result<([Pipe; 2], [u32; 3])> {
    let greet = |name: &str, attach: &Value| -> io::Result<(Pipe, Value)> {
        let mut pipe = Pipe::connect(ready[name].as_str().ok_or(io::ErrorKind::NotFound)?)?;
        // An Octropy that hangs may not hang us. Once it has answered, it may be silent for as long as it wants.
        pipe.set_read_timeout(Some(SOON * 2))?;
        pipe.set_write_timeout(Some(SOON * 5))?;
        let app = json!({ "id": APP, "version": env!("CARGO_PKG_VERSION"), "build": 1 });
        let mut hello = json!({ "t": "hello", "id": 1, "proto": "octropy-local/1", "api": [2, 2], "token": "", "conn": name, "app": app });
        if !attach.is_null() {
            hello["attach"] = attach.clone();
        }
        write(&pipe, CTL, 0, hello.to_string().as_bytes())?;
        let answer: Value = serde_json::from_slice(&read(&mut pipe)?.2)?;
        pipe.set_read_timeout(None)?;
        if answer["t"] == "welcome" { Ok((pipe, answer)) } else { Err(io::ErrorKind::Unsupported.into()) }
    };
    let (ctl, welcome) = greet("ctl", &Value::Null)?;
    let (rt, _) = greet("rt", &welcome["attach"])?;
    Ok(([ctl, rt], numbers(&welcome["node"]["version"])))
}

/// A piece: length (u32) of what follows, kind (u8), lane (u32), bytes.
fn write(mut pipe: &Pipe, kind: u8, lane: u32, body: &[u8]) -> io::Result<()> {
    let len = (body.len() as u32 + 5).to_be_bytes();
    pipe.write_all(&[&len[..], &[kind], &lane.to_be_bytes(), body].concat())
}

fn read(pipe: &mut impl Read) -> io::Result<(u8, u32, Vec<u8>)> {
    let mut head = [0; 9];
    pipe.read_exact(&mut head)?;
    let [len, lane] = [0, 5].map(|i| u32::from_be_bytes(head[i..i + 4].try_into().unwrap()));
    if !(5..=(4 << 20) + 64).contains(&len) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut body = vec![0; len as usize - 5];
    pipe.read_exact(&mut body)?;
    Ok((head[4], lane, body))
}

/// Somebody is known by the start of the hash of their key, and only they can answer with that key.
fn id_of(key: &[u8]) -> String {
    Sha256::digest(key)[..8].iter().map(|b| format!("{b:02x}")).collect()
}

/// A code is the person's key and name, a dot, and the two keys of their Design. Gives the id, and them as Octropy writes a friend down.
fn read_code(code: &str) -> Option<(String, Value)> {
    let code: String = code.split_whitespace().collect();
    let (person, keys) = code.strip_prefix(CODE)?.split_once('.')?;
    let [person, keys] = [person, keys].map(|t| base64(&t.replace('-', "+").replace('_', "/")).unwrap_or_default());
    let (person, name) = person.split_at_checked(32)?;
    let (sign, agree) = keys.split_at_checked(32).filter(|(_, agree)| agree.len() == 32)?;
    let id = id_of(sign);
    let friend = json!({
        "id": id, "name": clean(&String::from_utf8_lossy(name)), "sign": to_base64(sign), "agree": to_base64(agree), "person": to_base64(person),
        "requested": true, "addedAt": "2026-01-01T00:00:00Z", // It wants a date and nobody looks at it.
    });
    Some((id, friend))
}


/// A name from outside: short, and without signs that turn the text around it upside down.
fn clean(name: &str) -> String {
    let odd = |c: &char| c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}');
    name.chars().filter(|c| !odd(c)).take(64).collect::<String>().trim().into()
}

/// A pipe opened the ordinary way does one thing at a time: while one thread waits to read, another cannot write. So it is opened for
/// overlapping, and each thread waits for its own part. It has the few functions of a `UnixStream` that are used here.
#[cfg(windows)]
mod windows {
    use std::{fs, io, net::Shutdown, os::windows::prelude::*, ptr, sync::Arc, time::Duration};
    use windows_sys::Win32::{
        Foundation::{CloseHandle, ERROR_IO_PENDING, GetLastError, HANDLE},
        Storage::FileSystem::{FILE_FLAG_OVERLAPPED, ReadFile, WriteFile},
        System::{
            IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED},
            Threading::CreateEventW,
        },
    };

    pub struct Pipe(Arc<fs::File>);

    impl Pipe {
        pub fn connect(path: &str) -> io::Result<Pipe> {
            fs::OpenOptions::new().read(true).write(true).custom_flags(FILE_FLAG_OVERLAPPED).open(path).map(|f| Pipe(Arc::new(f)))
        }
        pub fn try_clone(&self) -> io::Result<Pipe> { Ok(Pipe(self.0.clone())) }
        pub fn set_read_timeout(&self, _: Option<Duration>) -> io::Result<()> { Ok(()) }
        pub fn set_write_timeout(&self, _: Option<Duration>) -> io::Result<()> { Ok(()) }
        pub fn shutdown(&self, _: Shutdown) -> io::Result<()> {
            unsafe { CancelIoEx(self.0.as_raw_handle(), ptr::null()) };
            Ok(())
        }
        fn run(&self, start: impl FnOnce(HANDLE, *mut OVERLAPPED) -> i32) -> io::Result<usize> {
            // SAFETY: the buffer, the event and `one` all stay where they are until the system is done with them.
            unsafe {
                let (pipe, event, mut n) = (self.0.as_raw_handle(), CreateEventW(ptr::null(), 1, 0, ptr::null()), 0);
                let mut one = OVERLAPPED { hEvent: event, ..Default::default() };
                let going = start(pipe, &mut one) != 0 || GetLastError() == ERROR_IO_PENDING;
                let done = going && GetOverlappedResult(pipe, &one, &mut n, 1) != 0;
                let result = if done { Ok(n as usize) } else { Err(io::Error::last_os_error()) };
                CloseHandle(event);
                result
            }
        }
    }
    impl io::Read for Pipe {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            self.run(|pipe, one| unsafe { ReadFile(pipe, buf.as_mut_ptr(), buf.len() as u32, ptr::null_mut(), one) })
        }
    }
    impl io::Write for &Pipe {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.run(|pipe, one| unsafe { WriteFile(pipe, buf.as_ptr(), buf.len() as u32, ptr::null_mut(), one) })
        }
        fn flush(&mut self) -> io::Result<()> { Ok(()) }
    }
}

#[cfg(test)]
mod tests;
