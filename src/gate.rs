//! Windows's webview already opens a connection before it asks whether a frame may go there, and the address alone tells something. So there
//! everything it wants from outside goes through this gate, which is shut unless a canvas is open that may load from the internet.
use std::{
    io::{self, Read, Write},
    net::{Shutdown, TcpListener, TcpStream},
    thread,
    time::Duration,
};

/// Always the same: two starts shortly after each other share one browser, and have to agree about it.
#[cfg_attr(not(windows), allow(dead_code))]
const PORT: u16 = 47_613;

/// What the webview is told when it starts. It looks up no names by itself either.
#[cfg(windows)]
pub fn words() -> String {
    format!("--proxy-server=127.0.0.1:{PORT} --proxy-bypass-list=<-loopback>")
}
#[cfg(windows)]
pub fn stand(may: impl Fn() -> bool + Send + 'static) {
    thread::spawn(move || loop {
        // An earlier start of ours may still be leaving. As long as nobody stands here nothing gets out at all.
        if let Ok(ear) = TcpListener::bind(("127.0.0.1", PORT)) { guard(&ear, &may) }
        thread::sleep(Duration::from_secs(2));
    });
}
fn guard(ear: &TcpListener, may: &impl Fn() -> bool) {
    for one in ear.incoming().flatten() {
        if may() { thread::spawn(move || through(one)); }
    }
}
/// "CONNECT host:port HTTP/1.1", and from then on whatever they say to each other. Nothing but that: only https.
fn through(mut near: TcpStream) -> io::Result<()> {
    near.set_read_timeout(Some(Duration::from_secs(10)))?;
    let (mut head, mut one) = (vec![], [0]);
    while !head.ends_with(b"\r\n\r\n") && head.len() < 8192 {
        near.read_exact(&mut one)?;
        head.push(one[0]);
    }
    let head = String::from_utf8_lossy(&head);
    let Some(to) = head.strip_prefix("CONNECT ").and_then(|h| h.split(' ').next()) else { return near.write_all(b"HTTP/1.1 403 Only https\r\n\r\n") };
    let Ok(mut far) = TcpStream::connect(to) else { return near.write_all(b"HTTP/1.1 502 Not there\r\n\r\n") };
    near.write_all(b"HTTP/1.1 200 Go on\r\n\r\n")?;
    near.set_read_timeout(None)?;
    let (mut back, mut from) = (near.try_clone()?, far.try_clone()?);
    thread::spawn(move || {
        let _ = io::copy(&mut from, &mut back);
        back.shutdown(Shutdown::Both)
    });
    let _ = io::copy(&mut near, &mut far);
    far.shutdown(Shutdown::Both)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shut_unless_it_may() {
        let far = TcpListener::bind("127.0.0.1:0").unwrap();
        let there = far.local_addr().unwrap();
        thread::spawn(move || for mut one in far.incoming().flatten() {
            let mut b = [0; 4];
            one.read_exact(&mut b).unwrap();
            one.write_all(&b.map(|c| c.to_ascii_uppercase())).unwrap();
        });
        let ask = |may: bool, what: String| {
            let ear = TcpListener::bind("127.0.0.1:0").unwrap();
            let gate = ear.local_addr().unwrap();
            thread::spawn(move || guard(&ear, &move || may));
            let mut c = TcpStream::connect(gate).unwrap();
            let _ = c.write_all(what.as_bytes());
            let mut all = String::new();
            let _ = c.read_to_string(&mut all);
            all
        };
        assert_eq!(ask(false, format!("CONNECT {there} HTTP/1.1\r\n\r\nword")), "");
        assert_eq!(ask(true, format!("CONNECT {there} HTTP/1.1\r\n\r\nword")), "HTTP/1.1 200 Go on\r\n\r\nWORD");
        assert!(ask(true, format!("GET http://{there}/ HTTP/1.1\r\n\r\n")).starts_with("HTTP/1.1 403"));
    }
}
