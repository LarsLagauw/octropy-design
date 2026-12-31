# Octropy Design

A design canvas that runs entirely on your own computer. Every frame is a real page of HTML and CSS, every canvas is one file, and you can work in
it together, from computer to computer, over Octropy. No account, no server, nothing leaves the computer by itself.

**Try the beta:** [Mac, Windows and Linux](https://github.com/LarsLagauw/octropy-design/releases/latest). What to press the first time is on
[octropy.net/design](https://octropy.net/design).

## Whose work this is

Octropy Design is a changed version of **[doop](https://github.com/doop-design/doop)**, the open-source design canvas by Kevin Goedecke and the doop
contributors. What it can do and how it feels come from them; thank you. We rebuilt it in Blood for performance and efficiency, and made it
compatible with Octropy. They did not make or approve this version, and "doop" and its logo are theirs. Everything that came along from others is in [NOTICE.md](NOTICE.md).

Octropy, the program that connects you with your friends, is separate, closed source, and not in this repository. The installers bring it along.
Without it everything but working together works.

## Working on it

Written in [Blood](https://blood-lang.org) 0.0.28, with the system's own webview for drawing (WebKit on the Mac, WebView2 on Windows, WebKitGTK on Linux)
and a little plain web code for the interface. `blood/` holds the program: `canvas` (a canvas and its file), `pdf` (reading PDFs), `host` (the window
and what else is the system's) and `app`. `web/` is the interface.

| To | Do |
|---|---|
| Run it | make the app (below) and open it |
| Test it | `tests/run.sh` (the code and the app itself), `tests/agents.py` (an agent over MCP), `tests/net.sh` (working together, needs an Octropy) |
| Measure it | `tests/measure.sh` (Mac) |
| Make the app | `apps/mac.sh` (on a Mac), `apps/linux.sh` (on Linux, with clang 19 and the headers of GTK 3 and WebKitGTK 4.1), `apps/windows.sh`; they put it in `target/apps/` |
| Let an agent design along | the app says how: Agents, then the plus. For Claude Code: `claude mcp add octropy-design -- <program> mcp`. A closed app opens when the agent first uses it, not when it connects |

The tests of the app need a release build: `cd blood && blood build app --release -o ../target/release/design`.

How a canvas is kept: [docs/file-format.md](docs/file-format.md). Canvases made with 0.1.0 and 0.2.0 do not open in 0.3.0 and later.

Licence: [GNU AGPL v3](LICENSE).
