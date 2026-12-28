//! Everything on a canvas is one tree: pages, frames, elements, texts. Each part has a small table of values.
//! "k" says what it is; "@name" is an attribute; "$name" one style property: [place, value]; "t" is text.
//! Nothing is ever deleted: it moves to the bin, which is a part of the same tree.
//!
//! A component is any element with `data-o-component`. A copy of it is a part "#use" with the component's id in "of". It keeps only
//! what is its own: "o:<part>:<key>" is a changed value of a part inside, "p:<name>" a setting, and its children fill the slots.
use html5ever::{LocalName, ParseOpts, QualName, ns, parse_document, parse_fragment, tendril::TendrilSink};
use loro::*;
use markup5ever_rcdom::{Handle, NodeData, RcDom};
use std::collections::{BTreeMap, HashSet};

pub struct Doc {
    pub doc: LoroDoc,
    pub tree: LoroTree,
}

/// A piece of HTML or CSS that is not in the tree yet. `id` is the part it says it was (`data-o`).
#[derive(Default, Clone, PartialEq)]
pub struct Node {
    pub kind: String,
    values: BTreeMap<String, LoroValue>,
    pub kids: Vec<Node>,
    id: Option<TreeID>,
}

/// "a: b; c: url(x;y)" in its declarations.
fn style(s: &str) -> Vec<(String, String)> {
    let (mut out, mut depth, mut quote, mut from) = (vec![], 0, None, 0);
    let mut put = |d: &str| {
        if let Some((k, v)) = d.split_once(':') {
            out.push((k.trim().to_string(), v.trim().to_string()))
        }
    };
    for (i, c) in s.char_indices() {
        match (c, quote) {
            (c, Some(q)) => {
                if c == q {
                    quote = None
                }
            }
            ('"' | '\'', _) => quote = Some(c),
            ('(', _) => depth += 1,
            (')', _) => depth -= 1,
            (';', _) if depth == 0 => {
                put(&s[from..i]);
                from = i + 1
            }
            _ => {}
        }
    }
    put(&s[from..]);
    out
}

/// A style sheet in its rules: (what stands before "{", what stands inside; None = a line like "@import x;").
fn rules(css: &str) -> Vec<(String, Option<&str>)> {
    let (mut out, mut depth, mut round, mut from, mut open, mut quote, mut i) = (vec![], 0, 0, 0, 0, None, 0);
    let b = css.as_bytes();
    while i < b.len() {
        match (b[i], quote) {
            (b'\\', _) => i += 1,
            (c, Some(q)) => {
                if c == q {
                    quote = None
                }
            }
            (b'/', _) if css[i..].starts_with("/*") => {
                let end = css[i + 2..].find("*/").map_or(b.len(), |e| i + e + 4);
                if depth == 0 && css[from..i].trim().is_empty() {
                    out.push((css[i..end].to_string(), None));
                    from = end
                }
                i = end;
                continue;
            }
            (c @ (b'"' | b'\''), _) => quote = Some(c),
            (b'(', _) => round += 1,
            (b')', _) => round -= 1,
            (_, _) if round > 0 => {}
            (b'{', _) => {
                if depth == 0 {
                    open = i
                }
                depth += 1
            }
            (b'}', _) => {
                depth -= 1;
                if depth == 0 {
                    out.push((css[from..open].trim().to_string(), Some(&css[open + 1..i])));
                    from = i + 1
                }
            }
            (b';', _) if depth == 0 => {
                out.push((css[from..=i].trim().to_string(), None));
                from = i + 1
            }
            _ => {}
        }
        i += 1
    }
    if !css[from.min(css.len())..].trim().is_empty() {
        out.push((css[from..].trim().to_string(), None))
    }
    out
}

const EMPTY: [&str; 14] =
    ["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"];

impl Doc {
    fn over(doc: LoroDoc) -> Doc {
        let tree = doc.get_tree("tree");
        tree.enable_fractional_index(0);
        Doc { doc, tree }
    }
    pub fn open(parts: &[Vec<u8>]) -> LoroResult<Doc> {
        let d = LoroDoc::new();
        d.import_batch(parts)?;
        Ok(Self::over(d))
    }
    pub fn part(&self, parent: impl Into<TreeParentId>, kind: &str) -> (TreeID, LoroMap) {
        let id = self.tree.create(parent).unwrap();
        let m = self.tree.get_meta(id).unwrap();
        m.insert("k", kind).unwrap();
        (id, m)
    }
    pub fn get(&self, id: TreeID, key: &str) -> Option<String> {
        match self.tree.get_meta(id).ok()?.get(key)? {
            ValueOrContainer::Value(LoroValue::String(s)) => Some(s.to_string()),
            ValueOrContainer::Value(LoroValue::List(l)) => l.get(1)?.as_string().map(|s| s.to_string()),
            ValueOrContainer::Container(Container::Text(t)) => Some(t.to_string()),
            _ => None,
        }
    }
    pub fn number(&self, id: TreeID, key: &str) -> Option<f64> {
        match self.tree.get_meta(id).ok()?.get(key)? {
            ValueOrContainer::Value(LoroValue::Double(n)) => Some(n),
            ValueOrContainer::Value(LoroValue::I64(n)) => Some(n as f64),
            _ => None,
        }
    }
    /// Whether a part or anything in it is so.
    pub fn any(&self, id: TreeID, so: &mut dyn FnMut(TreeID) -> bool) -> bool {
        so(id) || self.tree.children(id).unwrap_or_default().into_iter().any(|c| self.any(c, so))
    }
    /// Changes one style property and keeps its place among the others; `None` takes it away.
    pub fn set_style(&self, id: TreeID, prop: &str, value: Option<&str>) -> LoroResult<()> {
        let m = self.tree.get_meta(id)?;
        let key = format!("${prop}");
        (2..).map(|n| format!("{key}~{n}")).take_while(|k| m.get(k).is_some()).try_for_each(|k| m.delete(&k))?;
        let Some(value) = value else { return if m.get(&key).is_some() { m.delete(&key) } else { Ok(()) } };
        let place = match m.get(&key) {
            Some(ValueOrContainer::Value(LoroValue::List(l))) => l.first().cloned().unwrap_or(0.into()),
            _ => {
                let mut last = 0;
                m.for_each(|_, v| if let ValueOrContainer::Value(LoroValue::List(l)) = v { last = last.max(l.first().and_then(|n| n.as_i64()).map_or(0, |n| n + 1)) });
                last.into()
            }
        };
        m.insert(&key, LoroValue::List(vec![place, value.into()].into()))
    }

    /// Makes a new part of a node, with all that is in it. `at`: its place among the others, or the end.
    pub fn put(&self, parent: impl Into<TreeParentId>, at: Option<usize>, node: &Node) -> LoroResult<TreeID> {
        let parent = parent.into();
        if node.kind == "#use" {
            let is = |id: &TreeID, key: &str| self.tree.contains(*id) && self.get(*id, key).is_some();
            let main = node.values.get("of").and_then(|m| m.as_string()).and_then(|m| TreeID::try_from(m.as_str()).ok());
            // From another canvas, where that component is not: then it is what it looks like.
            if let (false, Some(plain)) = (main.is_some_and(|m| is(&m, "@data-o-component")), node.kids.first()) {
                return self.put(parent, at, plain);
            }
            // A copy of a copy has the same settings and changes.
            if let (Some(id), TreeParentId::Node(parent)) = (node.id.filter(|i| is(i, "of")), parent) {
                return self.double(id, parent, at);
            }
        }
        let id = match at {
            Some(at) if at < self.tree.children_num(parent).unwrap_or(0) => self.tree.create_at(parent, at)?,
            _ => self.tree.create(parent)?,
        };
        let m = self.tree.get_meta(id)?;
        m.insert("k", &*node.kind)?;
        for (key, value) in &node.values {
            self.value(&m, key, Some(value))?;
        }
        if node.kind != "#use" {
            node.kids.iter().try_for_each(|kid| self.put(id, None, kid).map(drop))?;
        }
        Ok(id)
    }
    /// Copies a part with all that is in it.
    pub fn double(&self, id: TreeID, parent: TreeID, at: Option<usize>) -> LoroResult<TreeID> {
        let tree = &self.tree;
        // What is in it, read before anything is made: a part may be copied into itself.
        let kids = tree.children(id).unwrap_or_default();
        let new = match at {
            Some(at) => tree.create_at(parent, at.min(tree.children_num(parent).unwrap_or(0)))?,
            None => tree.create(parent)?,
        };
        let (from, to) = (tree.get_meta(id)?, tree.get_meta(new)?);
        let mut values = vec![];
        from.for_each(|k, v| values.push((k.to_string(), v)));
        for (key, value) in values {
            match value {
                ValueOrContainer::Value(v) => to.insert(&key, v)?,
                ValueOrContainer::Container(Container::Text(t)) => to.insert_container(&key, LoroText::new())?.insert(0, &t.to_string())?,
                _ => {}
            }
        }
        for kid in kids {
            self.double(kid, new, None)?;
        }
        Ok(new)
    }
    /// The frame that a part stands in; nothing when it was thrown away.
    fn frame_of(&self, id: TreeID) -> Option<TreeID> {
        let mut at = Some(id);
        while let Some(id) = at {
            if self.get(id, "k").as_deref() == Some("frame") { return Some(id) }
            at = match self.tree.parent(id) { Some(TreeParentId::Node(p)) => Some(p), _ => None };
        }
        None
    }
    /// Text that people write is kept letter by letter, so that two can write in it. Everything else is one value.
    fn value(&self, m: &LoroMap, key: &str, value: Option<&LoroValue>) -> LoroResult<()> {
        match (m.get(key), value) {
            (Some(_), None) => m.delete(key),
            (Some(ValueOrContainer::Container(Container::Text(t))), Some(LoroValue::String(s))) => {
                t.update(s, Default::default()).map_err(|_| LoroError::DecodeError("text".into()))
            }
            (Some(ValueOrContainer::Value(old)), Some(new)) if old == *new => Ok(()),
            (None, Some(LoroValue::String(s))) if key == "t" && m.get("k").is_some_and(|k| k.as_value().is_some_and(|k| *k == "#text".into())) && !s.trim().is_empty() => {
                m.insert_container("t", LoroText::new())?.insert(0, s)
            }
            (_, Some(new)) => m.insert(key, new.clone()),
            (None, None) => Ok(()),
        }
    }
    /// Makes a part say what the node says, with as few changes as possible: what stayed the same keeps its id and its history.
    pub fn become_(&self, id: TreeID, node: &Node, bin: TreeID) -> LoroResult<()> {
        if node.kind == "#use" {
            return Ok(());
        }
        let m = self.tree.get_meta(id)?;
        let old: Vec<String> = m.keys().map(|k| k.to_string()).filter(|k| k.starts_with(['@', '$']) || k == "t").collect();
        for key in old.iter().filter(|k| !node.values.contains_key(*k)) {
            m.delete(key)?;
        }
        for (key, value) in &node.values {
            self.value(&m, key, Some(value))?;
        }
        self.fill(id, &node.kids, bin)
    }
    /// Makes a part and all in it as it was in an older state of the same canvas. What is still there, also in the bin, is the same part again.
    pub fn return_to(&self, old: &Doc, id: TreeID, bin: TreeID) -> LoroResult<()> {
        let (now, then) = (self.tree.get_meta(id)?, old.tree.get_meta(id)?);
        let frame = self.get(id, "k").as_deref() == Some("frame");
        // Of a frame its place and name stay as they are.
        let ours = |k: &str| k != "was" && k != "k" && (!frame || k == "w" || k == "h");
        let gone: Vec<String> = now.keys().map(|k| k.to_string()).filter(|k| ours(k) && then.get(k).is_none()).collect();
        gone.iter().try_for_each(|k| now.delete(k))?;
        let mut values = vec![];
        then.for_each(|k, v| if ours(k) {
            values.push((k.to_string(), match v {
                ValueOrContainer::Value(v) => v,
                ValueOrContainer::Container(Container::Text(t)) => t.to_string().into(),
                _ => return,
            }))
        });
        values.iter().try_for_each(|(k, v)| self.value(&now, k, Some(v)))?;
        let kids = old.tree.children(id).unwrap_or_default();
        for c in self.tree.children(id).unwrap_or_default() {
            if !kids.contains(&c) { self.tree.mov(c, bin)? }
        }
        for (at, c) in kids.into_iter().enumerate() {
            if self.tree.children(id).unwrap_or_default().get(at) != Some(&c) {
                self.tree.mov_to(c, id, at)?;
            }
            self.return_to(old, c, bin)?;
        }
        Ok(())
    }
    pub fn fill(&self, id: TreeID, kids: &[Node], bin: TreeID) -> LoroResult<()> {
        let mut free = self.tree.children(id).unwrap_or_default();
        let kind = |c: &TreeID| self.get(*c, "k").unwrap_or_default();
        // First those that say who they are, then in order: the same text or class, then just the same kind.
        // Something that stands in another frame stays there.
        let here = self.frame_of(id);
        let mut found: Vec<Option<TreeID>> = kids.iter().map(|n| n.id.filter(|i| self.tree.contains(*i) && kind(i) == n.kind && *i != id && self.frame_of(*i).is_none_or(|f| Some(f) == here))).collect();
        let mut seen = HashSet::new();
        found.iter_mut().for_each(|f| if f.is_some_and(|i| !seen.insert(i)) { *f = None });
        free.retain(|c| !seen.contains(c));
        for strict in [true, false] {
            let mut from = 0;
            for (node, found) in kids.iter().zip(&mut found).filter(|(_, f)| f.is_none()) {
                let same = |c: &TreeID| {
                    let like = |key: &str| self.get(*c, key).as_deref() == node.values.get(key).and_then(|v| v.as_string()).map(|s| s.as_str());
                    kind(c) == node.kind && (!strict || like("t") && like("@class") && like("@id")) && (node.kind != "#use" || like("of"))
                };
                if let Some(i) = (from..free.len()).find(|i| same(&free[*i])) {
                    *found = Some(free.remove(i));
                    from = i;
                }
            }
        }
        free.into_iter().try_for_each(|c| self.tree.mov(c, bin))?;
        for (at, (node, found)) in kids.iter().zip(found).enumerate() {
            match found {
                Some(c) => {
                    if self.tree.children(id).unwrap_or_default().get(at) != Some(&c) {
                        self.tree.mov_to(c, id, at)?;
                    }
                    self.become_(c, node, bin)?;
                }
                None => drop(self.put(id, Some(at), node)?),
            }
        }
        Ok(())
    }

    pub fn frame(&self, page: TreeID, name: &str, html: &str) -> LoroResult<TreeID> {
        let (id, m) = self.part(page, "frame");
        m.insert("name", name)?;
        parse(html).iter().try_for_each(|n| self.put(id, None, n).map(drop))?;
        Ok(id)
    }

    /// The HTML of everything in a part. `ids`: for the screen, where every element says which part it is.
    pub fn html(&self, id: TreeID, ids: bool) -> String {
        let mut out = String::new();
        self.tree.children(id).unwrap_or_default().iter().for_each(|c| self.write(*c, false, &mut out, &See { ids, ..See::default() }));
        out
    }
    /// The HTML of a part itself.
    pub fn outer(&self, id: TreeID, ids: bool) -> String {
        let mut out = String::new();
        self.write(id, false, &mut out, &See { ids, ..See::default() });
        out
    }
    /// The HTML of a frame or part for somebody who is going to change it. What must be known again when it comes back says who it is: a
    /// component, and a copy of one.
    pub fn source(&self, id: TreeID) -> String {
        let (mut out, see) = (String::new(), See { source: true, ..See::default() });
        match self.get(id, "k").as_deref() {
            Some("frame") => self.tree.children(id).unwrap_or_default().iter().for_each(|c| self.write(*c, false, &mut out, &see)),
            _ => self.write(id, false, &mut out, &see),
        }
        out
    }
    /// The first copy of a component in this HTML in which something was changed: that belongs to the component.
    pub fn strange(&self, nodes: &[Node]) -> Option<TreeID> {
        nodes.iter().find_map(|n| match (n.id, n.kids.first()) {
            (Some(id), Some(plain)) if n.kind == "#use" && self.tree.contains(id) => {
                let inside = self.tree.parent(id).and_then(|p| match p { TreeParentId::Node(p) => self.get(p, "k"), _ => None }).unwrap_or("body".into());
                let now = piece(&self.source(id), &inside);
                (now.first().and_then(|n| n.kids.first()) != Some(plain)).then_some(id)
            }
            _ => self.strange(&n.kids),
        })
    }
    /// The same for a part in a copy of a component: "copy/part".
    pub fn within(&self, path: &str) -> Option<String> {
        let (mut see, mut out) = (See::default(), String::new());
        let (copies, part) = path.rsplit_once('/')?;
        for copy in copies.split('/') {
            let copy = TreeID::try_from(copy).ok()?;
            see = self.copy(copy, TreeID::try_from(&*self.get(copy, "of")?).ok()?, &see);
        }
        self.write(TreeID::try_from(part).ok()?, false, &mut out, &see);
        Some(out)
    }
    pub fn css(&self, style: TreeID) -> String {
        let mut out = String::new();
        self.tree.children(style).unwrap_or_default().iter().for_each(|c| self.write(*c, true, &mut out, &See::default()));
        out
    }
    /// The values of a part as `see` changes them: (kind, text, attributes, style).
    pub fn values(&self, id: TreeID, see: &See) -> (String, String, BTreeMap<String, String>, String) {
        let (mut kind, mut text, mut attrs, mut css) = (String::new(), String::new(), BTreeMap::new(), BTreeMap::new());
        let mut take = |k: &str, v: &LoroValue| match (k.as_bytes()[0], v) {
            (b'k', LoroValue::String(s)) if k == "k" => kind = s.to_string(),
            (b't', LoroValue::String(s)) if k == "t" => text = s.to_string(),
            (b'@', LoroValue::String(s)) => drop(attrs.insert(k[1..].to_string(), s.to_string())),
            (b'@', LoroValue::Null) => drop(attrs.remove(&k[1..])),
            (b'$', LoroValue::List(l)) => {
                let (place, value) = (l.first().and_then(|n| n.as_i64()).copied().unwrap_or(0), l.get(1).and_then(|v| v.as_string()));
                css.insert(k[1..].to_string(), (place, value.map(|v| v.to_string()).unwrap_or_default()));
            }
            (b'$', LoroValue::Null) => drop(css.remove(&k[1..])),
            _ => {}
        };
        if let Ok(m) = self.tree.get_meta(id) {
            m.for_each(|k, v| match v {
                ValueOrContainer::Value(v) => take(k, &v),
                ValueOrContainer::Container(Container::Text(t)) => take(k, &t.to_string().into()),
                _ => {}
            });
        }
        let own = format!("{id}:");
        see.changes.range(own.clone()..).take_while(|(k, _)| k.starts_with(&own)).for_each(|(k, v)| take(&k[own.len()..], v));
        let mut css: Vec<_> = css.into_iter().map(|(k, (place, v))| (place, k, v)).collect();
        css.sort();
        let css: Vec<_> = css.iter().map(|(_, k, v)| format!("{}:{v}", k.split('~').next().unwrap())).collect();
        (kind, text, attrs, css.join(";"))
    }
    /// What a copy of a component changes: its own values on the outermost element, and those of the parts inside.
    fn copy(&self, id: TreeID, main: TreeID, see: &See) -> See {
        let (mut changes, mut settings) = (BTreeMap::new(), BTreeMap::new());
        for p in serde_json::from_str::<Vec<serde_json::Value>>(&self.get(main, "@data-o-props").unwrap_or_default()).unwrap_or_default() {
            let text = |v: &serde_json::Value| v.as_str().map_or_else(|| if v.is_null() { String::new() } else { v.to_string() }, |s| s.to_string());
            settings.insert(text(&p["name"]), text(&p["default"]));
        }
        let mut take = |k: &str, v: LoroValue| {
            if let Some(k) = k.strip_prefix("o:") {
                changes.insert(k.to_string(), v);
            } else if let (Some(k), Some(v)) = (k.strip_prefix("p:"), v.as_string()) {
                settings.insert(k.to_string(), v.to_string());
            } else if k.starts_with(['@', '$']) {
                changes.insert(format!("{main}:{k}"), v);
            }
        };
        if let Ok(m) = self.tree.get_meta(id) {
            m.for_each(|k, v| if let ValueOrContainer::Value(v) = v { take(k, v) });
        }
        // A copy inside a copy: the outer one may change parts of it too.
        let inside = format!("{id}/");
        see.changes.range(inside.clone()..).take_while(|(k, _)| k.starts_with(&inside)).for_each(|(k, v)| take(&format!("o:{}", &k[inside.len()..]), v.clone()));
        let own = format!("{id}:");
        see.changes.range(own.clone()..).take_while(|(k, _)| k.starts_with(&own)).for_each(|(k, v)| take(&k[own.len()..], v.clone()));
        See { ids: see.ids, source: see.source, path: format!("{}{id}/", see.path), changes, settings, copy: Some((id, main)), deep: see.deep + 1 }
    }
    pub fn write(&self, id: TreeID, raw: bool, out: &mut String, see: &See) {
        let (kind, text, mut attrs, css) = self.values(id, see);
        let kids = || self.tree.children(id).unwrap_or_default();
        match kind.as_str() {
            "#rule" => {
                *out += &text;
                let inside = kids();
                if !css.is_empty() || !inside.is_empty() || !(text.ends_with(';') || text.ends_with("*/")) {
                    *out += &format!("{{{css}");
                    if !css.is_empty() && !inside.is_empty() {
                        out.push(';')
                    }
                    inside.iter().for_each(|c| self.write(*c, true, out, see));
                    out.push('}');
                }
                out.push('\n')
            }
            "#text" if raw => out.push_str(&text),
            "#text" => out.push_str(&plain(&text)),
            "#comment" => *out += &format!("<!--{text}-->"),
            "#doctype" => *out += &format!("<!DOCTYPE {text}>"),
            "#use" => {
                let main = self.get(id, "of").and_then(|m| TreeID::try_from(&*m).ok()).filter(|m| see.deep < 8 && self.tree.contains(*m));
                if let Some(main) = main {
                    self.write(main, false, out, &self.copy(id, main, see));
                }
            }
            tag => {
                let is = |name: &str| see.settings.get(name).is_some_and(|v| !matches!(v.as_str(), "" | "false"));
                if let (Some(only), Some(_)) = (attrs.get("data-o-if"), see.copy) {
                    let shown = match only.split_once('=') {
                        Some((name, value)) => see.settings.get(name).is_some_and(|v| v == value),
                        None => only.strip_prefix('!').map_or_else(|| is(only), |name| !is(name)),
                    };
                    if !shown {
                        return;
                    }
                }
                let mut inner = see.changes.get(&format!("{id}:inner")).and_then(|v| v.as_string()).map(|s| s.to_string());
                if see.copy.is_some() {
                    for (what, name) in attrs.get("data-o-bind").cloned().unwrap_or_default().split(' ').filter_map(|b| b.split_once(':')) {
                        match (what, see.settings.get(name)) {
                            ("text", Some(v)) => inner = inner.or(Some(plain(v))),
                            (_, Some(v)) => drop(attrs.insert(what.into(), v.clone())),
                            _ => {}
                        }
                    }
                }
                if let Some((copy, main)) = see.copy.filter(|(_, main)| *main == id) {
                    ["data-o-component", "data-o-props"].iter().for_each(|a| drop(attrs.remove(*a)));
                    if see.ids || see.source {
                        attrs.insert("data-o-copy".into(), main.to_string());
                        attrs.insert("data-o".into(), format!("{}{copy}", see.path.strip_suffix(&format!("{copy}/")).unwrap_or_default()));
                    }
                } else if see.ids || see.source && see.copy.is_none() && attrs.contains_key("data-o-component") {
                    attrs.insert("data-o".into(), format!("{}{id}", see.path));
                }
                if !css.is_empty() {
                    attrs.insert("style".into(), css);
                }
                *out += &format!("<{tag}");
                for (k, v) in &attrs {
                    *out += &format!(" {k}=\"{}\"", v.replace('&', "&amp;").replace('"', "&quot;"));
                }
                out.push('>');
                if !EMPTY.contains(&tag) {
                    let raw = matches!(tag, "style" | "script");
                    let slot = attrs.get("data-o-slot").zip(see.copy).map(|(name, (copy, _))| {
                        let mine = self.tree.children(copy).unwrap_or_default();
                        mine.into_iter().filter(|c| self.get(*c, "@slot").as_ref() == Some(name)).collect::<Vec<_>>()
                    });
                    match (slot, inner) {
                        (Some(mine), _) if !mine.is_empty() => {
                            let see = See { ids: see.ids, source: see.source, deep: see.deep, ..See::default() };
                            mine.iter().for_each(|c| self.write(*c, raw, out, &see))
                        }
                        (_, Some(html)) => out.push_str(&html),
                        _ => kids().iter().for_each(|c| self.write(*c, raw, out, see)),
                    }
                    *out += &format!("</{tag}>");
                }
            }
        }
    }
}

impl Node {
    pub fn is_text(&self) -> bool {
        self.kind.starts_with('#') && self.kind != "#use"
    }
    pub fn like(&self, kind: &str) -> bool {
        self.kind == kind
    }
}

/// How a part is looked at: from inside a copy of a component its values can be others.
#[derive(Default, Clone)]
pub struct See {
    ids: bool,
    source: bool,
    path: String,
    changes: BTreeMap<String, LoroValue>,
    settings: BTreeMap<String, String>,
    copy: Option<(TreeID, TreeID)>,
    deep: u8,
}

fn plain(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('\u{a0}', "&nbsp;")
}

/// A whole page of HTML.
pub fn parse(html: &str) -> Vec<Node> {
    let dom = parse_document(RcDom::default(), ParseOpts::default()).one(html);
    dom.document.children.borrow().iter().filter_map(node).collect()
}
/// A piece of HTML as it would stand in an element of this kind.
pub fn piece(html: &str, inside: &str) -> Vec<Node> {
    if inside == "style" {
        return sheet(html);
    }
    let name = QualName::new(None, if inside == "svg" { ns!(svg) } else { ns!(html) }, LocalName::from(inside));
    let dom = parse_fragment(RcDom::default(), ParseOpts::default(), name, vec![], false).one(html);
    let html = dom.document.children.borrow().first().cloned();
    html.map(|h| h.children.borrow().iter().filter_map(node).collect()).unwrap_or_default()
}
fn declare(values: &mut BTreeMap<String, LoroValue>, prop: &str, value: &str) {
    // The same property twice (an older browser's fallback) stays twice.
    let place = values.values().filter(|v| matches!(v, LoroValue::List(_))).count() as i64;
    let twice = (2..).map(|n| format!("${prop}~{n}"));
    let free = std::iter::once(format!("${prop}")).chain(twice).find(|k| !values.contains_key(k)).unwrap();
    values.insert(free, LoroValue::List(vec![place.into(), value.into()].into()));
}
/// A style sheet, or the inside of a rule. Declarations stand before the rules inside it.
fn sheet(css: &str) -> Vec<Node> {
    let rule = |text: String| Node { kind: "#rule".into(), values: [("t".to_string(), text.into())].into(), ..Node::default() };
    let whole = |(before, inside): (String, Option<&str>)| {
        let mut node = rule(before);
        // "a:b;c:d" are declarations, "x{…}" rules: the last ";" before a "{" is the border.
        for (r, body) in inside.map(rules).unwrap_or_default() {
            match body {
                None if r.starts_with("/*") => node.kids.push(rule(r)),
                None => style(&r).iter().for_each(|(k, v)| declare(&mut node.values, k, v)),
                Some(b) => node.kids.extend(sheet(&format!("{r}{{{b}}}"))),
            }
        }
        node
    };
    rules(css).into_iter().map(whole).collect()
}
fn node(n: &Handle) -> Option<Node> {
    let mut out = Node::default();
    match &n.data {
        NodeData::Element { name, attrs, template_contents, .. } => {
            out.kind = name.local.to_string();
            for a in attrs.borrow().iter() {
                let key = match a.name.prefix.as_ref() {
                    Some(p) => format!("{p}:{}", a.name.local),
                    None => a.name.local.to_string(),
                };
                match &*key {
                    "style" => style(&a.value).iter().for_each(|(k, v)| declare(&mut out.values, k, v)),
                    "data-o" => out.id = TreeID::try_from(&*a.value).ok(),
                    _ => drop(out.values.insert(format!("@{key}"), (&*a.value).into())),
                }
            }
            for c in n.children.borrow().iter() {
                match &c.data {
                    NodeData::Text { contents } if out.kind == "style" => out.kids.extend(sheet(&contents.borrow())),
                    _ => out.kids.extend(node(c)),
                }
            }
            // A copy of a component comes back as it went out: only which copy it is counts.
            if let Some(LoroValue::String(main)) = out.values.get("@data-o-copy") {
                let (id, mut values) = (out.id.take(), BTreeMap::from([("of".to_string(), main.to_string().into())]));
                out.values.remove("@data-o-copy");
                values.extend(out.values.clone().into_iter().filter(|(k, _)| k.starts_with('$') && ["left", "top", "position"].contains(&&k[1..])));
                return Some(Node { kind: "#use".into(), values, id, kids: vec![out] });
            }
            if let Some(t) = &*template_contents.borrow() {
                out.kids.extend(t.children.borrow().iter().filter_map(node))
            }
        }
        NodeData::Text { contents } => {
            out.kind = "#text".into();
            out.values.insert("t".into(), (&**contents.borrow()).into());
        }
        NodeData::Comment { contents } => {
            out.kind = "#comment".into();
            out.values.insert("t".into(), (&**contents).into());
        }
        NodeData::Doctype { name, .. } => {
            out.kind = "#doctype".into();
            out.values.insert("t".into(), (&**name).into());
        }
        _ => return None,
    }
    Some(out)
}
