# The file format

**One canvas is one file, `Name.design`, that you can see, copy, mail and back up.** It holds everything: pages, frames,
pictures, fonts and the whole history. Nothing else is needed to open it. It was tried out in `spikes/format` and is now `src/log.rs` (the file), `src/doc.rs` (the tree and HTML) and `src/canvas.rs` (what one can do with it).

## How it works

**1. The file only grows at the end.** It is a row of records: length, checksum, kind, bytes. Every change is a small record
added at the end. If the app or the computer stops halfway, at most the last, half-written record is dropped on opening.
Now and then the app tidies up: it writes a new file next to the old one and swaps them in one step.

Kinds: *snapshot* (everything until here), *changes*, *asset* (a picture or font, stored once however often it is used, and
read only when it is shown).

**2. Everything on the canvas is one tree.** Pages hold frames, frames hold elements, elements hold elements and text. Style
sheets are in the tree too, rule by rule. Each part has an id that never changes and a small table of values: one value per
attribute, one per style property. HTML goes in and comes out; the layers panel, selecting, styling and agents all use this
same tree.

**3. Two copies come together by themselves.** Each change knows what it was based on, so two files that were edited apart
can be put together in either order and give the same result. No server decides. This is done by **Loro** (Rust, MIT licence), a library
for exactly this. The same mechanism later carries live co-designing over Octropy: only the new changes are sent.

**4. Nothing is ever deleted.** Deleting moves a part to a bin inside the file. And every earlier state stays in the history.

## What is in the tree

Every part has `k`, what it is. At the top stand, once each and made when they are needed:

| Part | In it |
|---|---|
| `page` | frames, in the order they lie on each other. Values: name, colour behind it, the frame a prototype starts with |
| `frame` | the page of HTML. Values: name, x, y, w, h, angle, status, theme, locked, hidden, and `loose` for a shape that lies on the canvas without a frame |
| `bin` | what was thrown away, with where it was |
| `tokens`, `themes`, `fonts` | named values, each with its value per theme (`v`, `v:dark`); fonts point at an asset |
| `rules`, `decisions` | short texts that agents read first |
| `comments` | each with the page, frame and layer it stands on, and its answers |
| `settings` | the name of the canvas among friends, whether it may use the internet, statuses of its own and who may approve |

In a frame an element has its attributes as `@name` and its own style as `$property`. A **component** is an ordinary element with `data-o-component`; a
copy is a part `#use` that says whose copy it is (`of`), its settings (`p:Label`) and what it changed by itself (`o:<part>:<what>`). So a copy
holds nothing twice, and following the component costs nothing. Links of a **prototype** stand on the element (`data-o-go`).

**Versions** need nothing extra: every state since the beginning is in the file. A step has who and when with it; steps of one person within a
minute count as one version. **Tidying up** happens on opening, when there are more than 400 loose changes: everything becomes one piece again, with
its history, in a new file that takes the old one's place only when it is whole.

Two programs cannot write in one file: the second gets a message (on Windows the app is simply open only once).

The program's own things (pictures for the list, who you work with, the word for agents) are not in the documents folder but in the system's place for
that, so they do not travel along when somebody has their documents copied to other computers.

## What happens when both changed something

| One copy | The other | Together |
|---|---|---|
| retypes a title | makes it blue | both |
| changes the size of an element | changes its colour | both |
| types in a sentence | types in the same sentence | both, and it is reported |
| moves a section | writes in it | both |
| moves a section | moves it elsewhere | it stands in one place, never twice |
| deletes a section or a frame | changes something in it | it comes back, and it is reported |
| makes it green | makes it blue | one is shown, both are reported, the other is one click away |

"Reported" means Design shows a short list after coming together. Only the last row needs a person to choose.

## What was tested

- The ten test frames go in and come out with the same meaning; nine compared in Chrome are the same **pixel for pixel**
  (the tenth never stands still).
- Killed 60 times while saving, 1,195 confirmed changes: none lost.
- A file cut off at each of 3,749 places and damaged at 536: it always opened, with everything that stood before that place.
  What could not be read is kept in a file beside it, not thrown away.
- Ten merges like the ones above, both ways round: both copies always ended up the same.

Not tested: pulling the plug for real (the app asks the Mac to write through to the disk itself, which is what protects against that), and
files made on Windows and Linux.

| | 10 frames | 100 frames | 1,000 frames |
|---|---|---|---|
| File, with pictures | 0.3 MB | 1.3 MB | 11.7 MB |
| The same after 20,000 changes, tidied up | 0.3 MB | 1.4 MB | 11.7 MB |
| Open, on a busy Mac | 3 ms | 27 ms | 0.2 to 1.0 s |
| Memory | 5 MB | 26 MB | 82 MB |

Recording a change takes less than 0.01 ms. Making certain it is on the disk takes about 7 ms, in the background. Other programs were
being built on the same computer while measuring.

## What it costs

- The HTML is written neatly in our own way: spaces inside a tag, the kind of quotes and the order of attributes are not kept. What it
  shows is the same.
- A canvas is not a text file you can open in an editor. "Export as a folder of HTML files" gives that, at any time.
- We depend on Loro. If it ever stopped, the files stay readable with the version we have, and the HTML export is the way out.

## What else was considered

| | Why not |
|---|---|
| A folder with an HTML file per frame | Readable, but two edited copies cannot come together without somebody comparing by hand. |
| SQLite | Safe against crashes, but copying it while it is open can give a broken copy, and it does nothing for coming together. |
| HTML as one shared text (as in shared text editors) | Tried on style sheets: green and blue together became `color:bluegen`. |
| Automerge or Yjs in place of Loro | Good, but neither has a tree whose parts can be moved, so a section moved on both sides can appear twice. |
