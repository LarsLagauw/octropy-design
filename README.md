# Octropy Design

A design canvas that runs entirely on your own computer. Every frame is a real page of HTML and CSS, every canvas is one file, and you can work in
it together, from computer to computer, over Octropy. No account, no server, nothing leaves the computer by itself.

**Try the beta:** [Mac, Windows and Linux](https://github.com/LarsLagauw/octropy-design/releases/latest). What to press the first time is on
[octropy.net/design](https://octropy.net/design).

## Whose work this is

Octropy Design is a changed version of **[doop](https://github.com/doop-design/doop)**, the open-source design canvas by Kevin Goedecke and the doop
contributors. What it can do and how it feels come from them; thank you. We rebuilt it in Rust for performance and efficiency, and made it
compatible with Octropy. They did not make or approve this version, and "doop" and its logo are theirs. Everything that came along from others is in [NOTICE.md](NOTICE.md).

Octropy, the program that connects you with your friends, is separate, closed source, and not in this repository. The installers bring it along.
Without it everything but working together works.

## Working on it

Written in Rust, with the system's own webview for drawing (WebKit on the Mac, WebView2 on Windows, WebKitGTK on Linux) and a little plain web code for
the interface.

| To | Do |
|---|---|
| Run it | `cargo run --release` |
| Test it | `tests/run.sh` (Rust and the app itself), `tests/agents.py` (an agent over MCP), `tests/net.sh` (working together, needs an Octropy) |
| Measure it | `tests/measure.sh` (Mac) |
| Make the app | `apps/mac.sh`, `apps/linux.sh`, `apps/windows.sh` (on Linux); they put it in `target/apps/` |
| Let an agent design along | the app says how: Agents, then the plus. For Claude Code: `claude mcp add octropy-design -- <program> mcp` |

How a canvas is kept: [docs/file-format.md](docs/file-format.md).

Licence: [GNU AGPL v3](LICENSE).
