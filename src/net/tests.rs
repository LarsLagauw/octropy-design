use super::*;
use std::process::{Child, Stdio};

fn bytes(hex: &str) -> Vec<u8> {
    (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap()).collect()
}

/// A few pieces as Octropy writes them, and what it refuses, we refuse.
#[test]
fn pieces_as_octropy_writes_them() {
    let ping = bytes("0000001901000000007b2274223a2270696e67222c226964223a37307d");
    assert_eq!(read(&mut &ping[..]).unwrap(), (CTL, 0, br#"{"t":"ping","id":70}"#.to_vec()));
    assert_eq!(read(&mut &bytes("0000000b030000000673747265616d")[..]).unwrap(), (BYTES, 6, b"stream".to_vec()));
    assert_eq!(read(&mut &bytes("00000009050000000200040000")[..]).unwrap(), (CREDIT, 2, STEP.to_be_bytes()[4..].to_vec()));
    assert_eq!(read(&mut &bytes("0000000603ffffffff00")[..]).unwrap(), (BYTES, u32::MAX, vec![0]));
    // Too long, too short, and cut off.
    for bad in ["004000410100000000", "0000000401000000ff", "0000000b03000000067374", "0000"] {
        assert!(read(&mut &bytes(bad)[..]).is_err(), "{bad}");
    }
}

#[test]
fn codes_and_names() {
    for text in ["", "a", "ab", "abc", "abcd"] {
        assert_eq!(base64(&to_base64(text.as_bytes())).unwrap(), text.as_bytes());
    }
    let part = |b: &[u8]| to_base64(b).replace('+', "-").replace('/', "_").replace('=', "");
    let (person, keys) = ([&[251; 32][..], "Zoë\u{202e}".as_bytes()].concat(), [[7; 32], [9; 32]].concat());
    let code = format!(" DESIGN1-{}.\n{} ", part(&person), part(&keys));
    let (id, friend) = read_code(&code).unwrap();
    assert_eq!((id.len(), &friend["name"], &friend["agree"]), (16, &json!("Zoë"), &json!(to_base64(&[9; 32]))));
    for bad in ["", "DESIGN1-", "DESIGN1-.", "DESIGN1-é.é", &code.replace("DESIGN1", "SYN1"), &code[..code.len() - 9]] {
        assert!(read_code(bad).is_none(), "{bad}");
    }
}

/// The Octropy that came along is put down once, replaces an older one, and leaves one that is as new alone.
#[test]
fn octropy_is_set_up() {
    let dir = std::env::temp_dir().join(format!("design-setup-{}", std::process::id()));
    let (data, from) = (dir.join("data"), dir.join("from"));
    // On the Mac it is a folder, elsewhere one file.
    let program = |root: &Path| if cfg!(target_os = "macos") { root.join(NODE).join("Contents/MacOS/octropy-node") } else { root.join(NODE) };
    let bring = |version: &str| {
        std::fs::create_dir_all(program(&from).parent().unwrap()).unwrap();
        std::fs::write(program(&from), version).unwrap();
        #[cfg(unix)]
        std::fs::set_permissions(program(&from), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        std::fs::write(from.join("version.json"), json!({ "version": version }).to_string()).unwrap();
        install(&data, &from).unwrap();
        std::fs::read_to_string(program(&data.join("node"))).unwrap()
    };
    assert_eq!(installed(&data), None);
    assert_eq!([bring("0.1.35"), bring("0.1.9"), bring("0.2.0"), bring("0.2")], ["0.1.35", "0.1.35", "0.2.0", "0.2.0"]);
    assert_eq!(installed(&data), Some(data.join("node").join(NODE)));
    #[cfg(unix)]
    assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(program(&data.join("node"))).unwrap().permissions()) & 0o777, 0o755);
    // Nothing half is left behind.
    assert!(["coming", "going"].iter().all(|n| !data.join("node").join(n).exists()));
    std::fs::remove_dir_all(dir).unwrap();
}

/// Many pieces of sense and nonsense, as a broken Octropy or a bad friend could send them. Nothing falls over, and a message only
/// comes from somebody on the list who said who they are.
#[test]
fn whatever_comes() {
    let came = Arc::new(Mutex::new([0; 3]));
    let count = came.clone();
    let on = move |e| match e {
        Event::Came { from, .. } | Event::Blip { from, .. } => {
            assert_eq!(from, "f1");
            count.lock().unwrap()[0] += 1;
        }
        Event::Gone { .. } => count.lock().unwrap()[1] += 1,
        Event::Changed(s) => count.lock().unwrap()[2] += s.friends.iter().filter(|f| f.online).count(),
    };
    let (_net, mut hub, _told) = Net::parts("nowhere".into(), on);
    let mut seed = 1u64;
    let mut any = |n: u64| {
        seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        (seed >> 33) % n
    };
    for _ in 0..300_000 {
        let what = match any(12) {
            0 => {
                let t = ["app.registered", "people.state", "people.changed", "people.code.is", "people.knock.signed", "conn.opened", "stream.opened", "conn.closed",
                    "error", "conn.failed", "", "conn.in", "conn.in", "stream.in", "stream.in"];
                let ids = [json!("f1"), json!("f1"), json!("f2"), json!(null), json!(7)];
                let friend = json!({ "id": "f1", "name": ids[any(5) as usize], "requested": any(2) == 0, "request_arrived": any(2) == 0 });
                let friends = [json!([friend]), json!([friend]), json!([friend, 5]), json!({})];
                let (key, alpn) = (["AAAA", "?", ""][any(3) as usize], [CANVAS, CANVAS, BELL][any(3) as usize]);
                let v = json!({
                    "t": t[any(15) as usize], "id": any(9) + hub.last.saturating_sub(4), "cid": any(4), "lane": any(4), "uni": any(9) == 0, "alpn": alpn,
                    "from": ids[any(5) as usize], "friends": friends[any(4) as usize], "pendingKnocks": [{ "card": { "name": "x", "sign": key } }, 1],
                    "profile": ids[any(5) as usize], "device": { "id": "me" }, "code": "SYN1-x",
                });
                In::Got(0, CTL, 0, v.to_string().into())
            }
            1..6 => {
                let len = any(9) as u32;
                let start = if any(200) == 0 { u32::MAX } else { len }.to_be_bytes();
                In::Got(0, BYTES, any(4) as u32, [&start[..], &vec![b'a'; len as usize], &vec![0; any(3) as usize * 4]].concat())
            }
            6 => In::Got(0, CREDIT, any(4) as u32, vec![0; any(6) as usize]),
            7 => In::Got(0, any(9) as u8, any(4) as u32, vec![b'{'; any(9) as usize]),
            8 => In::Send(["f1", "f2"][any(2) as usize].into(), vec![1; any(9) as usize]),
            9 => In::Blip("f1".into(), vec![]),
            10 if any(500) == 0 => In::Lost(0),
            10 if any(50) == 0 => In::Remove("f1".into()),
            _ => In::Answer("f2".into(), any(2) == 0),
        };
        hub.take(what);
        if any(4) == 0 {
            hub.calls();
        }
        assert!(hub.links.len() < 5 && hub.asks.len() < 3);
    }
    assert!(came.lock().unwrap().iter().all(|n| *n > 100), "{came:?}");
}

/// Without Octropy: said once, and then nothing.
#[test]
fn without_octropy() {
    let me = Copy::start(&std::env::temp_dir().join("design-no-octropy"));
    me.net.wake(false);
    me.net.add("nonsense");
    me.net.send("nobody", vec![1]);
    me.until("the end of it", |e| matches!(e, Event::Gone { .. }));
    let state = me.net.state();
    assert_eq!((state.octropy, &state.me), ("missing", &None));
    assert!(state.problem.unwrap().contains("DESIGN1"));
    assert!(me.got.recv_timeout(Duration::from_secs(1)).is_err());
}

/// An Octropy of our own, in a box of the Mac's that lets nothing past this computer.
struct Node {
    child: Child,
    data: PathBuf,
    /// Another app was here before Design.
    shared: bool,
}

const BOX: &str = r#"(version 1)(allow default)(deny network*)(allow network-bind (local ip))(allow network* (local unix-socket) (remote unix-socket))
    (allow network-inbound (local ip "localhost:*"))(allow network-outbound (remote ip "localhost:*"))
    (deny network-outbound (literal "/private/var/run/mDNSResponder"))"#;

/// The box holds: a word to an address that leads nowhere does not even leave.
fn check_the_box() {
    let out = |rules: &str| Command::new("sandbox-exec").args(["-p", rules, "bash", "-c", "echo x 2>&- >/dev/udp/192.0.2.1/9"]).stderr(Stdio::null()).status().unwrap().success();
    assert!(out("(version 1)(allow default)") && !out(BOX), "the box is open");
}

impl Node {
    fn start(data: PathBuf, shared: bool) -> Node {
        let program = std::env::var_os("OCTROPY_NODE").expect("OCTROPY_NODE; tests/net.sh sets it");
        std::fs::create_dir_all(&data).unwrap();
        let mut start = Command::new("sandbox-exec");
        start.args(["-p", BOX]).arg(program).args(["--daemon", "--data"]).arg(&data).env("HOME", &data);
        let child = start.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
        let node = Node { child, data, shared };
        for _ in 0..100 {
            if node.line().is_some() {
                return node;
            }
            thread::sleep(Duration::from_millis(100));
        }
        panic!("Octropy does not start in {}", node.data.display());
    }

    fn line(&self) -> Option<Pipe> {
        let ready = json_file(&self.data.join("run/ready.json"));
        (ready["pid"] == self.child.id()).then(|| open(&ready).ok().map(|(line, _)| line.into_iter().next().unwrap()))?
    }

    /// Asks as another app would, and gives everything it hears until the last answer.
    fn ask(&self, all: &[Value]) -> Vec<Value> {
        let (mut line, mut heard) = (self.line().unwrap(), Vec::<Value>::new());
        for (id, what) in all.iter().enumerate() {
            let mut what = what.clone();
            what["id"] = (id + 5).into();
            write(&line, CTL, 0, what.to_string().as_bytes()).unwrap();
            while heard.last().is_none_or(|v| v["id"] != what["id"]) {
                heard.push(serde_json::from_slice(&read(&mut line).unwrap().2).unwrap());
                assert!(heard.last().unwrap()["t"] != "error", "{heard:?}");
            }
        }
        heard
    }

    /// Where Design is reached: at a door of its own if another app was here first, and otherwise at Octropy's.
    fn at(&self) -> Vec<String> {
        // Setting what was set already changes nothing, but makes Octropy say where it is.
        let settings = json!({ "t": "settings", "relays": [], "localOnly": false, "carry": true, "holdFriends": true, "holdStrangers": true, "multipeer": "node" });
        let heard = self.ask(&[settings.clone(), settings]);
        let ports = |all: Vec<&str>| Vec::from_iter(all.iter().filter_map(|a| a.rsplit(':').next()?.parse::<u16>().ok()));
        let first = ports(heard.iter().filter_map(|v| v["bound"].as_array()).flatten().filter_map(Value::as_str).collect());
        let all = Command::new("lsof").args(["-nP", "-a", "-iUDP", "-Fn", "-p"]).arg(self.child.id().to_string()).output().unwrap().stdout;
        let own: Vec<u16> = ports(String::from_utf8(all).unwrap().lines().collect()).into_iter().filter(|p| !first.contains(p)).collect();
        assert!(!first.is_empty() && !own.is_empty(), "{first:?} {own:?}");
        if self.shared { own } else { first }.iter().map(|p| format!("127.0.0.1:{p}")).collect()
    }

    /// As it stops for an update of itself.
    fn stop(&mut self) {
        Command::new("kill").arg(self.child.id().to_string()).status().unwrap();
        self.child.wait().unwrap();
    }
}
impl Drop for Node {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Without the internet nobody can look up where the others are, so they are told.
fn introduce(all: &[(&Node, &Copy)]) {
    let hint = |(node, copy): &(&Node, &Copy)| json!({ "key": read_code(&copy.net.state().me.unwrap().code).unwrap().1["sign"], "at": node.at() });
    let hints: Vec<Value> = all.iter().map(hint).collect();
    all.iter().for_each(|(node, _)| drop(node.ask(&[json!({ "t": "hints.set", "hints": hints })])));
}

/// A copy of Design, as far as this file is concerned.
struct Copy {
    net: Net,
    got: Receiver<Event>,
    /// Somebody was online, if only for a moment.
    met: Arc<Mutex<bool>>,
}

impl Copy {
    fn start(data: &Path) -> Copy {
        let ((tell, got), met) = (channel(), Arc::new(Mutex::new(false)));
        let seen = met.clone();
        let on = move |e| {
            *seen.lock().unwrap() |= matches!(&e, Event::Changed(s) if s.friends.iter().any(|f| f.online));
            let _ = tell.send(e);
        };
        Copy { net: Net::start_at(data.into(), on), got, met }
    }
    fn until(&self, what: &str, mut is: impl FnMut(&Event) -> bool) -> Event {
        let end = Instant::now() + Duration::from_secs(45);
        loop {
            match self.got.recv_timeout(end.saturating_duration_since(Instant::now())) {
                Ok(e) if is(&e) => return e,
                Ok(_) => {}
                Err(_) => panic!("waited for {what}; it is {:#?}", self.net.state()),
            }
        }
    }
    fn state(&self, what: &str, is: impl Fn(&State) -> bool) -> State {
        let now = self.net.state();
        if is(&now) {
            return now;
        }
        let Event::Changed(state) = self.until(what, |e| matches!(e, Event::Changed(s) if is(s))) else { unreachable!() };
        state
    }
    fn came(&self) -> Vec<u8> {
        let Event::Came { bytes, .. } = self.until("a message", |e| matches!(e, Event::Came { .. })) else { unreachable!() };
        bytes
    }
}

/// Everything at once, with three Octropys of our own: `tests/net.sh` runs it.
#[test]
#[ignore = "needs Octropy; run tests/net.sh"]
fn together() {
    let start = Instant::now();
    let say = |what: &str| println!("{:5.1} s  {what}", start.elapsed().as_secs_f32());
    let dir = PathBuf::from(std::env::var_os("DESIGN_NET_DIR").expect("DESIGN_NET_DIR; tests/net.sh sets it"));
    check_the_box();
    let [node_a, mut node_b, node_c] = ["a", "b", "c"].map(|n| Node::start(dir.join(n), n == "b"));
    // On B another app was there first, as on a computer with Neptunion.
    let first = json!({ "t": "app.register", "appId": "org.example", "developer": "org.example", "container": "org.example", "displayName": "First", "appVersion": "1" });
    node_b.ask(&[first, json!({ "t": "people.init", "profile": { "display_name": "First" } })]);
    say("three Octropys run");

    let [a, b, c] = [&node_a, &node_b, &node_c].map(|n| Copy::start(&n.data));
    assert_eq!(a.state("Octropy", |s| s.octropy == "ready").me, None);
    let me = |copy: &Copy, name: &str| {
        copy.net.rename(name);
        copy.net.wake(false);
        copy.state("my code", |s| s.me.as_ref().is_some_and(|m| m.name == name)).me.unwrap()
    };
    let (anna, bob, _) = (me(&a, "Anna"), me(&b, "Bob"), me(&c, "Carol"));
    thread::sleep(Duration::from_secs(1)); // Until each has its address.
    introduce(&[(&node_a, &a), (&node_b, &b), (&node_c, &c)]);
    say("each has a code");

    a.net.add(&anna.code);
    assert!(a.state("a problem", |s| s.problem.is_some()).problem.unwrap().contains("own"));
    a.net.add(&bob.code);
    let asked = a.state("Bob in the list", |s| !s.friends.is_empty());
    assert_eq!(asked.friends, [Friend { id: bob.id.clone(), name: "Bob".into(), online: false, asked: true }]);
    let ask = b.state("the question", |s| !s.asks.is_empty());
    assert_eq!((ask.asks, ask.friends.len()), (vec![Ask { id: anna.id.clone(), name: "Anna".into() }], 0));
    say("Anna asked Bob");
    b.net.answer(&anna.id, true);
    let there = |name: &'static str| move |s: &State| matches!(&s.friends[..], [f] if f.name == name && f.online && !f.asked) && s.asks.is_empty();
    a.state("Bob to be there", there("Bob"));
    b.state("Anna to be there", there("Anna"));
    say("they are friends, and the line is there");

    for i in 0..500u32 {
        a.net.send(&bob.id, i.to_string().into());
        b.net.send(&anna.id, vec![7; i as usize]);
    }
    for i in 0..500u32 {
        assert_eq!((b.came(), a.came()), (i.to_string().into_bytes(), vec![7; i as usize]));
    }
    say("500 small messages each way, in order");
    let big: Vec<u8> = (0..5_000_000u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 24) as u8).collect();
    a.net.send(&bob.id, big.clone());
    b.net.send(&anna.id, big.clone());
    a.net.send(&bob.id, b"after".to_vec());
    assert!(Sha256::digest(b.came()) == Sha256::digest(&big) && Sha256::digest(a.came()) == Sha256::digest(&big));
    assert_eq!(b.came(), b"after");
    say("5 MB each way at once, and a small one after it");
    a.net.send(&bob.id, vec![1; MOST]);
    assert!(b.came() == vec![1; MOST]);
    say("64 MB");
    for i in 0..50 {
        a.net.blip(&bob.id, vec![i; 1100]);
        thread::sleep(Duration::from_millis(5));
    }
    a.net.send(&bob.id, vec![]);
    let mut blips = 0;
    b.until("the end of the blips", |e| {
        blips += matches!(e, Event::Blip { from, bytes } if *from == anna.id && bytes.len() == 1100) as u32;
        matches!(e, Event::Came { .. })
    });
    assert!(blips > 25, "{blips}");
    say(&format!("{blips} of 50 blips"));

    // Carol knows Anna's code and asks. Until Anna says yes she gets no further, whatever she sends.
    c.net.add(&anna.code);
    a.state("Carol's question", |s| s.asks.len() == 1);
    for _ in 0..3 {
        c.net.send(&anna.id, b"let me in".to_vec());
        c.until("nothing to get through", |e| matches!(e, Event::Gone { .. }));
    }
    a.net.answer(&a.net.state().asks[0].id, false);
    a.state("no more question", |s| s.asks.is_empty());
    assert!(!a.got.try_iter().any(|e| matches!(e, Event::Came { .. } | Event::Blip { .. })));
    assert!(!*c.met.lock().unwrap() && c.net.state().friends[0].asked && a.net.state().friends.len() == 1);
    say("a stranger stays outside");

    node_b.stop();
    a.until("Bob to be gone", |e| matches!(e, Event::Gone { friend } if *friend == bob.id));
    b.until("Anna to be gone", |e| matches!(e, Event::Gone { friend } if *friend == anna.id));
    b.state("Octropy to be gone", |s| s.octropy != "ready");
    let node_b = Node::start(node_b.data.clone(), true);
    b.state("Octropy", |s| s.octropy == "ready" && s.me.is_some());
    thread::sleep(Duration::from_secs(1));
    introduce(&[(&node_a, &a), (&node_b, &b)]);
    a.state("Bob to be back", there("Bob"));
    b.state("Anna to be back", there("Anna"));
    a.net.send(&bob.id, b"again".to_vec());
    assert_eq!(b.came(), b"again");
    say("Bob's Octropy stopped and started, and they found each other again");

    a.net.remove(&bob.id);
    a.state("nobody", |s| s.friends.is_empty());
    b.until("Anna to be gone", |e| matches!(e, Event::Gone { .. }));
    b.net.send(&anna.id, b"still there?".to_vec());
    b.until("nothing to get through", |e| matches!(e, Event::Gone { .. }));
    assert!(!a.got.try_iter().any(|e| matches!(e, Event::Came { .. })));
    say("removed is removed");

    // Both ask, both call. One line remains.
    b.net.remove(&anna.id);
    b.state("nobody", |s| s.friends.is_empty());
    a.net.add(&bob.code);
    b.net.add(&anna.code);
    a.state("Bob, again", there("Bob"));
    b.state("Anna, again", there("Anna"));
    thread::sleep(Duration::from_secs(3));
    a.net.send(&bob.id, b"one".to_vec());
    b.net.send(&anna.id, b"two".to_vec());
    assert_eq!((b.came(), a.came()), (b"one".to_vec(), b"two".to_vec()));
    say("both asked at once, and nobody had to answer");
}

/// Two windows of the app, each with an Octropy of its own: Anna adds Bob with his code, shares a canvas, and they work in it.
#[test]
#[ignore = "needs Octropy; run tests/net.sh"]
fn two_windows() {
    let start = Instant::now();
    let dir = PathBuf::from(std::env::var_os("DESIGN_NET_DIR").expect("DESIGN_NET_DIR; tests/net.sh sets it")).join("windows");
    check_the_box();
    let (node_a, node_b) = (Node::start(dir.join("a"), false), Node::start(dir.join("b"), false));
    let (tell, said) = channel::<(char, String)>();
    let kit = std::fs::read_to_string("tests/kit.js").unwrap() + &std::fs::read_to_string("tests/together.js").unwrap();
    let window = |who: char, node: &Node, code: &str| {
        let home = dir.join(format!("{who}-home"));
        let script = dir.join(format!("{who}.js"));
        std::fs::write(&script, format!("(async () => {{ const WHO = '{who}', CODE = '{code}'; localStorage.clear(); {kit} }})()")).unwrap();
        let app = std::env::var("APP").unwrap_or("target/release/design".into());
        let mut child = Command::new(app).arg(home.join(if who == 'a' { "Plan.design" } else { "Own.design" }))
            .envs([("DESIGN_HOME", &home), ("DESIGN_OCTROPY", &node.data), ("DESIGN_TRY", &script)]).stdout(Stdio::piped()).spawn().unwrap();
        let (out, tell) = (child.stdout.take().unwrap(), tell.clone());
        thread::spawn(move || io::BufRead::lines(io::BufReader::new(out)).map_while(Result::ok).for_each(|l| drop(tell.send((who, l)))));
        child
    };
    let mut good = 0;
    let mut hear = |until: &str| loop {
        let (who, line) = said.recv_timeout(Duration::from_secs(60)).expect("nothing more was said");
        if !line.starts_with("READY") { println!("{:5.1} s  {who} {line}", start.elapsed().as_secs_f32()) }
        assert!(!line.contains("BAD") && !line.contains("ERROR"), "{line}");
        good += line.contains("ALL GOOD") as usize;
        if let Some(rest) = line.strip_prefix(until) { return (rest.trim().to_string(), good) }
    };
    let mut a = window('a', &node_a, "");
    let anna = hear("CODE").0;
    let mut b = window('b', &node_b, &anna);
    let bob = hear("CODE").0;
    thread::sleep(Duration::from_secs(1));
    let hints: Vec<Value> = [(&node_a, &anna), (&node_b, &bob)].map(|(n, c)| json!({ "key": read_code(c).unwrap().1["sign"], "at": n.at() })).into();
    [&node_a, &node_b].iter().for_each(|n| drop(n.ask(&[json!({ "t": "hints.set", "hints": hints })])));
    while hear("ALL GOOD").1 < 2 {}
    a.wait().unwrap();
    b.wait().unwrap();
}
