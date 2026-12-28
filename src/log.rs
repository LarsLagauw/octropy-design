//! The file: a short heading and then records, only ever added at the end.
//! Record = length (u32), checksum over the rest (u32), kind (u8), bytes. A record that is not whole does not count.
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::Path,
};

const HEAD: &[u8; 8] = b"DESIGN\x01\n";
/// Everything up to here in one go.
pub const SNAPSHOT: u8 = 1;
/// The changes since the record before.
pub const CHANGES: u8 = 2;
/// A picture or font: the hash of its bytes, the length of its kind ("image/png"), its kind, its bytes. Opening only notes its place.
pub const ASSET: u8 = 3;

pub struct Log {
    pub file: File,
    pub end: u64,
    assets: HashMap<String, Asset>,
}

/// Where an asset's bytes stand in the file.
#[derive(Clone)]
struct Asset {
    kind: String,
    at: u64,
    len: usize,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn record(kind: u8, parts: &[&[u8]]) -> Vec<u8> {
    let len: usize = parts.iter().map(|p| p.len()).sum();
    let mut out = Vec::with_capacity(len + 9);
    out.extend((len as u32).to_le_bytes());
    out.extend([0; 4]);
    out.push(kind);
    parts.iter().for_each(|p| out.extend(*p));
    let sum = check(kind, &out[9..]);
    out[4..8].copy_from_slice(&sum.to_le_bytes());
    out
}

impl Log {
    /// Opens or makes the file; gives the newest snapshot and all changes after it. `lost` = bytes at the end that were not whole.
    pub fn open(path: &Path) -> io::Result<(Log, Vec<Vec<u8>>, u64)> {
        // Not `append`: on Windows such a file cannot be cut off again.
        let mut file = OpenOptions::new().read(true).write(true).create(true).truncate(false).open(path)?;
        let size = file.metadata()?.len();
        let (mut parts, mut assets) = (Vec::new(), HashMap::new());
        let mut at = HEAD.len() as u64;
        if size < at {
            file.set_len(0)?;
            file.write_all(HEAD)?;
            file.sync_data()?;
            return Ok((Log { file, end: at, assets }, parts, size));
        }
        let mut head = [0; 9];
        file.seek(SeekFrom::Start(0))?;
        file.read_exact(&mut head[..8])?;
        if head[..8] != HEAD[..] {
            return Err(io::Error::other("this is not a Design file"));
        }
        while at + 9 <= size {
            file.seek(SeekFrom::Start(at))?;
            file.read_exact(&mut head)?;
            let len = u32::from_le_bytes(head[..4].try_into().unwrap()) as u64;
            let (sum, kind, next) = (u32::from_le_bytes(head[4..8].try_into().unwrap()), head[8], at + 9 + len);
            if next > size {
                break;
            }
            // Of an asset only the start is read, unless it is the last record: that one may be half written.
            let whole = kind != ASSET || next == size;
            let mut body = vec![0; if whole { len } else { len.min(300) } as usize];
            file.read_exact(&mut body)?;
            if whole && check(kind, &body) != sum {
                break;
            }
            match kind {
                ASSET if body.len() > 33 && body.len() >= 33 + body[32] as usize => {
                    let start = 33 + body[32] as usize;
                    let kind = String::from_utf8_lossy(&body[33..start]).into();
                    assets.insert(hex(&body[..32]), Asset { kind, at: at + 9 + start as u64, len: len as usize - start });
                }
                SNAPSHOT => parts = vec![body],
                CHANGES => parts.push(body),
                _ => {}
            }
            at = next;
        }
        if at < size {
            // Never throw away what we cannot read: put it beside the file first.
            let mut rest = Vec::new();
            file.seek(SeekFrom::Start(at))?;
            file.read_to_end(&mut rest)?;
            std::fs::write(path.with_extension("rest"), rest)?;
            file.set_len(at)?;
        }
        Ok((Log { file, end: at, assets }, parts, size - at))
    }

    pub fn add(&mut self, kind: u8, parts: &[&[u8]]) -> io::Result<()> {
        let bytes = record(kind, parts);
        // Always behind the last whole piece: what was left half written before is written over.
        self.file.seek(SeekFrom::Start(self.end))?;
        self.file.write_all(&bytes)?;
        self.end += bytes.len() as u64;
        Ok(())
    }

    /// Only after this is it certain to be on the disk, also when the power goes (F_FULLFSYNC on the Mac).
    pub fn sync(&self) -> io::Result<()> {
        self.file.sync_data()
    }

    /// Keeps a picture or font once, however often it is used, and gives its name.
    pub fn keep(&mut self, kind: &str, bytes: &[u8]) -> io::Result<String> {
        let hash = Sha256::digest(bytes);
        let name = hex(&hash);
        if !self.assets.contains_key(&name) {
            let at = self.end + 9 + 33 + kind.len() as u64;
            self.add(ASSET, &[&hash, &[kind.len() as u8], kind.as_bytes(), bytes])?;
            self.assets.insert(name.clone(), Asset { kind: kind.into(), at, len: bytes.len() });
        }
        Ok(name)
    }

    /// This program works in it: two that write in one file would spoil it.
    pub fn hold(&self) -> io::Result<()> {
        // On Windows nobody could read it any more either; there the app is open only once.
        if cfg!(unix) && matches!(self.file.try_lock(), Err(std::fs::TryLockError::WouldBlock)) {
            return Err(io::Error::other("this canvas is open in another program"));
        }
        Ok(())
    }
    /// Writes the file anew with everything up to here as one piece. The old one stays until the new one is whole.
    pub fn renew(&mut self, path: &Path, snapshot: &[u8]) -> io::Result<()> {
        let new = path.with_extension("new");
        let _ = std::fs::remove_file(&new);
        let (mut log, ..) = Log::open(&new)?;
        for name in self.assets.keys().cloned().collect::<Vec<_>>() {
            if let Some((kind, bytes)) = self.asset(&name) {
                log.keep(&kind, &bytes)?;
            }
        }
        if self.assets.len() != log.assets.len() {
            return std::fs::remove_file(new); // Something in it cannot be read: then it stays as it is.
        }
        log.add(SNAPSHOT, &[snapshot])?;
        log.sync()?;
        drop(log);
        std::fs::rename(&new, path)?;
        *self = Log::open(path)?.0;
        self.hold()?;
        Ok(())
    }
    pub fn has(&self, name: &str) -> bool {
        self.assets.contains_key(name)
    }
    /// The kind and bytes of an asset, if it is there and undamaged.
    pub fn asset(&mut self, name: &str) -> Option<(String, Vec<u8>)> {
        let Asset { kind, at, len } = self.assets.get(name)?.clone();
        let mut bytes = vec![0; len];
        self.file.seek(SeekFrom::Start(at)).ok()?;
        self.file.read_exact(&mut bytes).ok()?;
        (hex(&Sha256::digest(&bytes)) == name).then_some((kind, bytes))
    }
}

fn check(kind: u8, body: &[u8]) -> u32 {
    let mut h = crc32fast::Hasher::new();
    h.update(&[kind]);
    h.update(body);
    h.finalize()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Cuts a file off at every byte and damages it at many: everything before that place must open, and nothing is thrown away.
    #[test]
    fn half_a_file_still_opens() {
        let dir = std::env::temp_dir().join(format!("design-log-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (path, mut ends) = (dir.join("a.design"), vec![]);
        let (mut log, ..) = Log::open(&path).unwrap();
        let picture = log.keep("image/png", &[7; 500]).unwrap();
        for i in 0..9u8 {
            log.add(CHANGES, &[&[i; 40]]).unwrap();
            ends.push(log.end as usize);
        }
        assert_eq!(log.keep("image/png", &[7; 500]).unwrap(), picture);
        assert_eq!(log.end as usize, ends[8]);
        let whole = std::fs::read(&path).unwrap();
        let first = ends[0] - 49;
        let opens = |bytes: &[u8], upto: usize| {
            std::fs::write(&path, bytes).unwrap();
            let (mut log, parts, lost) = Log::open(&path).unwrap();
            assert_eq!(parts.len(), ends.iter().filter(|e| **e <= upto).count());
            assert_eq!(log.asset(&picture).is_some(), upto >= first);
            assert_eq!(std::fs::metadata(&path).unwrap().len() + lost, bytes.len().max(8) as u64);
        };
        (8..=whole.len()).for_each(|cut| opens(&whole[..cut], cut));
        for at in first..whole.len() {
            let mut hurt = whole.clone();
            hurt[at] ^= 0x10;
            opens(&hurt, at);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
