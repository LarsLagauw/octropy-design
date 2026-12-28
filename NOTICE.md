# Notice

Octropy Design is a modified version of **doop** (https://github.com/doop-design/doop), copyright Kevin Goedecke
and the doop contributors, licensed under the GNU Affero General Public License v3. It is being rewritten
in Rust from doop's source at commit `dc282b11c1a943c52654fa2ece62763d7bcc3e38` (after v0.20.0). The work
on this version began on 27 December 2026. Octropy Design is under the same licence: the
source belongs with every copy that is given to somebody.

"doop" and its logo are trademarks of their owner and are not used as the name or look of this app.

Other people's work that comes along keeps its own licence, and is listed here when it is brought in
(name, where it is from, licence, where its licence text is in this repository):

- Inter, the Latin variable font from `@fontsource-variable/inter` (https://github.com/rsms/inter), SIL Open Font License 1.1,
  in the interface (`web/fonts/inter.woff2`) and inside the test frame `spikes/frames/01-landing.html`. Licence text: `licenses/Inter-OFL.txt`
- Geist Mono, the Latin variable font (https://github.com/vercel/geist-font; from `@fontsource-variable/geist-mono`), SIL Open
  Font License 1.1, in the interface (`web/fonts/geist-mono.woff2`). Licence text: `licenses/GeistMono-OFL.txt`
- Icons from Lucide (https://lucide.dev), ISC licence: those of the interface in `web/icons.js`, and all of them for use in designs in
  `web/icons.bin` (made by `tools/all-icons.mjs`). Licence text: `licenses/Lucide.txt`
- 337 Rust crates, used as they are. The list with every licence and its text: `licenses/crates.txt` (made by `tools/licences.py`, which stops
  when one has a licence that may not go into an AGPL-3.0 program). The largest: Loro (MIT) for the tree and coming together, wry and tao (MIT or
  Apache-2.0) for the window and the system's webview, html5ever (MIT or Apache-2.0) for reading HTML, hayro (MIT or Apache-2.0) and lopdf (MIT) for PDF.
- The icon `apps/icon.svg` is drawn by us.
- The example canvas `apps/Example.design` and the test frames are our own; the example has Inter in it.
- Ready Google fonts are not in the app. They are fetched from Google, one by one, when somebody chooses one; their licences are at fonts.google.com.
- **Octropy** (https://octropy.net) is a separate program, closed source, that is not part of this one: no code of it is in Design or in this source.
  Design talks to it over its local socket to work together with others, and works without it. The installers bring it along beside Design, unchanged and
  with its maker's permission; it keeps its own licence, and the AGPL of Design does not cover it.
- In our experiments, which are not in the public source: `spikes/blitz/src/gpu.rs` follows `metal.rs` of anyrender_skia 0.14 (https://github.com/DioxusLabs/anyrender), MIT or Apache-2.0.
- Also there, `spikes/blitz`: the list of symbol fonts and the way boxes are worked out come from doop's BlitzKit (`ios/BlitzKit`), under the same
  licence as doop itself.
