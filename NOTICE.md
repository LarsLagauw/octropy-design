# Notice

Octropy Design is a modified version of **doop** (https://github.com/doop-design/doop), copyright Kevin Goedecke
and the doop contributors, licensed under the GNU Affero General Public License v3. It was rewritten from doop's source
at commit `dc282b11c1a943c52654fa2ece62763d7bcc3e38` (after v0.20.0), first in Rust, and since 0.3.0 it is rebuilt in
Blood (https://blood-lang.org) for performance and efficiency, and made compatible with Octropy. The work on this
version began on 27 December 2026. Octropy Design is under the same licence: the source belongs with every copy that is
given to somebody.

"doop" and its logo are trademarks of their owner and are not used as the name or look of this app.

Other people's work that comes along keeps its own licence, and is listed here when it is brought in
(name, where it is from, licence, where its licence text is in this repository):

In the program
- Blood 0.0.28 (https://github.com/anomalyco/blood), MIT licence: its standard library and runtime, and its `objc` and
  `pdf` packages, unchanged, in `blood/vendor/`. Of what the standard library takes from others, these parts end up in the
  program: Unicode character data (Unicode License V3), Zstandard's match planner (BSD), libdeflate's lazy match search
  (MIT), parts of FDLIBM's mathematics (Sun's notice), and the number printing of Zmij (MIT) and Dragonbox (Apache 2.0
  with LLVM exceptions). Licence texts: `licenses/Blood.txt`, and the `LICENSE` beside each package.
- In the Windows program, Microsoft's WebView2 loader (SDK 1.0.4443.33), BSD 3-Clause. Licence text: `licenses/WebView2.txt`

In the interface and in designs
- Inter, the Latin variable font from `@fontsource-variable/inter` (https://github.com/rsms/inter), SIL Open Font License 1.1,
  in the interface (`web/fonts/inter.woff2`) and inside the test frame `spikes/frames/01-landing.html`. Licence text: `licenses/Inter-OFL.txt`
- Geist Mono, the Latin variable font (https://github.com/vercel/geist-font; from `@fontsource-variable/geist-mono`), SIL Open
  Font License 1.1, in the interface (`web/fonts/geist-mono.woff2`). Licence text: `licenses/GeistMono-OFL.txt`
- Icons from Lucide (https://lucide.dev), ISC licence: those of the interface in `web/icons.js`, and all of them for use in designs in
  `web/icons.bin` (made by `tools/all-icons.mjs`). Licence text: `licenses/Lucide.txt`
- Ready Google fonts are not in the app. They are fetched from Google, one by one, when somebody chooses one; their licences are at fonts.google.com.

Tables
- `blood/canvas/entities.blood`: the names HTML has for characters, from the WHATWG HTML standard
  (https://html.spec.whatwg.org), by way of Python's `html.entities`. BSD 3-Clause as code: `licenses/BSD-3-Clause.txt`
- `blood/pdf/standard.blood`: the Foxit fonts of PDFium (https://pdfium.googlesource.com/pdfium), which stand in for the
  14 standard fonts of PDF, by way of hayro-font 0.6.0. BSD 3-Clause: `licenses/BSD-3-Clause.txt`
- `blood/pdf/cjk.blood`: which characters the four Asian collections stand for, from Adobe's CMap resources
  (https://github.com/adobe-type-tools/cmap-resources; the copy that came with poppler-data). BSD 3-Clause:
  `licenses/BSD-3-Clause.txt`
- `blood/pdf/cmaps.blood`: Adobe's predefined character maps, from the same resources, by way of the bundle of
  hayro-cmap 0.1.2 (https://github.com/LaurenzV/hayro), packed anew. BSD 3-Clause: `licenses/BSD-3-Clause.txt`
- `blood/pdf/encodings.blood`: the encodings of PDF and the names of glyphs, made from the tables of hayro-font 0.6.0
  (https://github.com/LaurenzV/hayro, MIT or Apache 2.0). In them: the Adobe Glyph List (BSD 3-Clause), the Mac and
  Windows encodings by way of Apache PDFBox (Apache 2.0), glyph names that TeX fonts use, the standard strings of CFF
  fonts by way of read-fonts (MIT or Apache 2.0) and the Macintosh glyph names by way of ttf-parser (MIT or Apache 2.0).
  Licence texts: `licenses/PDF-tables.txt`, `licenses/BSD-3-Clause.txt`, `licenses/Apache-2.0.txt`
- `blood/pdf/cmyk.blood`: the colour profile CGATS001Compat-v2-micro from
  https://github.com/saucecontrol/Compact-ICC-Profiles, CC0 1.0 (public domain).

The rest of reading PDFs (`blood/pdf/`) is written from the specifications of PDF, its fonts and its picture formats.

Ours
- The icon `apps/icon.svg` is drawn by us.
- The example canvas `apps/Example.design` and the test frames are our own; the example has Inter in it.

Beside it
- **Octropy** (https://octropy.net) is a separate program, closed source, that is not part of this one: no code of it is in Design or in this source.
  Design talks to it over its local socket to work together with others, and works without it. The installers bring it along beside Design, unchanged and
  with its maker's permission; it keeps its own licence, and the AGPL of Design does not cover it.

In our experiments, which are not in the public source
- `spikes/blitz/src/gpu.rs` follows `metal.rs` of anyrender_skia 0.14 (https://github.com/DioxusLabs/anyrender), MIT or Apache-2.0.
- Also there, `spikes/blitz`: the list of symbol fonts and the way boxes are worked out come from doop's BlitzKit (`ios/BlitzKit`), under the same
  licence as doop itself.
