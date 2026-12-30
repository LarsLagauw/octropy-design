# The file format

**One canvas is one file, `Name.design`, that you can see, copy, mail and back up.** It holds everything: pages, frames,
pictures, fonts and the whole history. Nothing else is needed to open it. It is written by `blood/canvas`: `log.blood`
(the file), `codec.blood` (changes as bytes), `doc.blood` and `state.blood` (the tree) and `render.blood` (HTML again).

This is the format of Octropy Design **0.3.0 and later**. Canvases made with 0.1.0 and 0.2.0 have another one: 0.3.0 does
not open them, and leaves them exactly as they are. Keep 0.2.0 to open those.

## How it works

**1. The file only grows at the end.** After eight bytes that name it (`DESIGN`, the byte 2, a new line) stands a row of
records:

| Bytes | What |
|---|---|
| 4 | length of the body, little-endian |
| 4 | CRC-32 of the kind and the body |
| 1 | kind: 1 *snapshot* (everything until here), 2 *changes* (since the record before), 3 *asset* (a picture or font) |
| length | the body |

Every change is a small record added at the end. If the app or the computer stops halfway, at most the last, half-written
record is left out on opening; what cannot be read is kept in a `.rest` file beside the canvas, not thrown away. Now and
then the app tidies up (on opening, when there are more than 400 records of changes): it writes a new file next to the old
one and swaps them in one step.

An *asset* is the SHA-256 of its bytes, the length of its type (`image/png`), the type and the bytes: stored once however
often it is used, and read only when it is shown.

A snapshot and changes are the same thing, a list of changes: the bytes `DC1`, how many, and each with its writer, its
numbers, when and by whom, what it built on, and its operations. Numbers are LEB128, texts a length and UTF-8, values JSON.

**2. Everything on the canvas is one tree.** Pages hold frames, frames hold elements, elements hold elements and text. Style
sheets are in the tree too, rule by rule. Each part has a name that never changes and a small table of values: one value per
attribute, one per style property. HTML goes in and comes out; the layers panel, selecting, styling and agents all use this
same tree. An operation makes a part, moves it, sets one value, types letters or takes letters away (or brings them back).

**3. Two copies come together by themselves.** Each change knows what it was based on. All changes are done in one order,
by their Lamport number and then their writer, which respects what was known and is the same everywhere; one that arrives
late is put in its place and what came after is done again. So two copies with the same changes show the same, whichever
way round they came together. No server decides. Text that is typed in is kept letter by letter, so two can type in one
sentence. The same mechanism carries co-designing over Octropy: only what the other one lacks is sent.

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

**Versions** need nothing extra: every state since the beginning is in the file. A change has who and when with it; changes
of one writer within a minute, with nothing in between, count as one version.

Two programs cannot write in one file: the second gets a message (on Windows the app is simply open only once).

The program's own things (pictures for the list, who you work with, the word for agents) are not in the documents folder but in the system's place for
that, so they do not travel along when somebody has their documents copied to other computers.

## What happens when both changed something

| One copy | The other | Together |
|---|---|---|
| retypes a title | makes it blue | both |
| changes the size of an element | changes its colour | both |
| types in a sentence | types in the same sentence | both |
| moves a section | writes in it | both |
| moves a section | moves it elsewhere | it stands in one place, never twice |
| deletes a section or a frame | changes something in it | it comes back, and it is reported |
| makes it green | makes it blue | one is shown, and it is reported |

"Reported" means Design shows a short message after coming together.

## What was tested

`blood test canvas` (in `blood/`):

- Writers that change one tree at random, apart and together, with undo, redo and reopening in between: whoever has the same
  changes sees the same.
- A canvas file cut off or damaged at many places always opens, with everything that was saved before that place.
- A canvas of 0.1 or 0.2 is refused and stays byte for byte what it was.
- A second program cannot write in an open canvas; a file written anew keeps every change, picture and font.

Not tested: pulling the plug for real (the app asks the Mac to write through to the disk itself, which is what protects
against that).

## What it costs

- The HTML is written neatly in our own way: spaces inside a tag, the kind of quotes and the order of attributes are not kept. What it
  shows is the same.
- A canvas is not a text file you can open in an editor. "Export as a folder of HTML files" gives that, at any time.

## What else was considered

| | Why not |
|---|---|
| A folder with an HTML file per frame | Readable, but two edited copies cannot come together without somebody comparing by hand. |
| SQLite | Safe against crashes, but copying it while it is open can give a broken copy, and it does nothing for coming together. |
| HTML as one shared text (as in shared text editors) | Tried on style sheets: green and blue together became `color:bluegen`. |
