use crate::{Database, serial};
use rusqlite::{Connection, params};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{BufReader, Read},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Manager, State};

pub struct Inbox {
    root: PathBuf,
    candidates: Mutex<HashMap<String, PathBuf>>,
}
#[derive(Serialize)]
pub struct Location {
    path: Option<PathBuf>,
    auto: bool,
}
impl Inbox {
    pub fn new(db: &Connection, root: PathBuf) -> rusqlite::Result<Self> {
        db.execute_batch("CREATE TABLE IF NOT EXISTS csv_location(id INTEGER PRIMARY KEY CHECK(id=1),folder TEXT,relative INTEGER,auto INTEGER)")?;
        db.execute("INSERT OR IGNORE INTO csv_location VALUES(1,NULL,0,1)", [])?;
        Ok(Self {
            root,
            candidates: Mutex::default(),
        })
    }
    fn location(&self, db: &Connection) -> rusqlite::Result<Location> {
        db.query_row("SELECT folder,relative,auto FROM csv_location", [], |row| {
            let path = match row.get::<_, Option<String>>(0)? {
                None => Some(self.root.clone()),
                Some(s) if row.get::<_, i64>(1)? == 2 => Some(self.root.join(s)),
                Some(s) if row.get::<_, bool>(1)? => {
                    Some(self.root.ancestors().last().unwrap().join(s))
                }
                Some(s) => Some(s.into()),
            };
            Ok(Location {
                path,
                auto: row.get(2)?,
            })
        })
    }
    fn set(&self, db: &Connection, path: &Path) -> rusqlite::Result<Location> {
        let drive = self.root.ancestors().last().unwrap();
        // A subfolder moves with the app. A sibling on the same drive follows its drive letter.
        let (stored, mode) = if let Ok(sub) = path.strip_prefix(&self.root) {
            (sub, 2)
        } else if let Ok(sub) = path.strip_prefix(drive) {
            (sub, 1)
        } else {
            (path, 0)
        };
        db.execute(
            "UPDATE csv_location SET folder=?1,relative=?2,auto=1",
            params![stored.to_string_lossy(), mode],
        )?;
        self.location(db)
    }
}
#[tauri::command]
pub fn csv_location(db: State<Database>, inbox: State<Inbox>) -> Result<Location, String> {
    crate::run(db, |c| inbox.location(c))
}
#[tauri::command]
pub fn auto_csv(
    db: State<Database>,
    inbox: State<Inbox>,
    enabled: bool,
) -> Result<Location, String> {
    crate::run(db, |c| {
        c.execute("UPDATE csv_location SET auto=?1", [enabled])?;
        inbox.location(c)
    })
}

#[cfg(windows)]
fn pick(w: &tauri::WebviewWindow) -> Result<Option<PathBuf>, String> {
    use windows::Win32::{System::Com::*, UI::Shell::*};
    use windows::core::{HRESULT, Result as WinResult};
    let owner = w.hwnd().map_err(|e| e.to_string())?;
    // Keep COM objects on this thread and release the shell-allocated path before uninitializing.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|e| e.to_string())?;
        let result = (|| -> WinResult<Option<PathBuf>> {
            let dialog: IFileOpenDialog =
                CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            dialog.SetOptions(
                dialog.GetOptions()?
                    | FOS_PICKFOLDERS
                    | FOS_FORCEFILESYSTEM
                    | FOS_PATHMUSTEXIST
                    | FOS_NOCHANGEDIR,
            )?;
            if let Err(e) = dialog.Show(Some(owner)) {
                if e.code() == HRESULT::from_win32(1223) {
                    return Ok(None);
                }
                return Err(e);
            }
            let ptr = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
            let path = ptr.to_string();
            CoTaskMemFree(Some(ptr.0.cast()));
            Ok(Some(PathBuf::from(path?)))
        })();
        CoUninitialize();
        result.map_err(|e| e.to_string())
    }
}
#[cfg(not(windows))]
fn pick(_: &tauri::WebviewWindow) -> Result<Option<PathBuf>, String> {
    Err("ntvibe:windows".into())
}

#[tauri::command]
pub async fn choose_csv_folder(window: tauri::WebviewWindow) -> Result<Location, String> {
    std::thread::spawn(move || {
        let selected = pick(&window)?;
        let inbox = window.state::<Inbox>();
        crate::run(window.state::<Database>(), |db| match selected {
            Some(p) => inbox.set(db, &p),
            None => inbox.location(db),
        })
    })
    .join()
    .map_err(|_| "ntvibe:pickFolder")?
}

#[derive(Serialize)]
pub struct Candidate {
    key: String,
    name: String,
    path: PathBuf,
    program: String,
    date: String,
    serial: Option<String>,
}
#[derive(Serialize, Default)]
pub struct Report {
    files: Vec<Candidate>,
    unreadable: usize,
}

fn inspect(
    path: &Path,
    root: &Path,
    seen: &mut HashSet<Vec<u8>>,
) -> std::io::Result<Option<Candidate>> {
    let mut reader = BufReader::new(fs::File::open(path)?);
    let mut header = Vec::new();
    reader.by_ref().take(16384).read_to_end(&mut header)?;
    let text = String::from_utf8_lossy(&header);
    let mut records = text
        .lines()
        .filter(|l| l.starts_with("9;") && l.split(';').count() >= 8);
    let Some(first) = records.next() else {
        return Ok(None);
    };
    if records.next().is_none()
        || !text
            .lines()
            .any(|l| l.starts_with("7;") || l.starts_with("82;Controller;"))
    {
        return Ok(None);
    }
    let mut hash = Sha256::new();
    hash.update(&header);
    let mut block = [0; 65536];
    loop {
        let n = reader.read(&mut block)?;
        if n == 0 {
            break;
        }
        hash.update(&block[..n]);
    }
    let digest = hash.finalize();
    if !seen.insert(digest.to_vec()) {
        return Ok(None);
    }
    let stamp = first.split(';').nth(1).unwrap_or_default();
    let date = match stamp.split_once(' ') {
        Some((d, t)) => format!(
            "{} {}",
            d.split('.').rev().collect::<Vec<_>>().join("-"),
            t.chars().take(5).collect::<String>()
        ),
        None => stamp.to_owned(),
    };
    let program = text
        .lines()
        .find(|l| l.starts_with("3;"))
        .and_then(|l| l.split(';').nth(3))
        .unwrap_or("")
        .trim()
        .to_owned();
    Ok(Some(Candidate {
        key: hex(&digest),
        name: path.file_name().unwrap().to_string_lossy().into(),
        path: path.strip_prefix(root).unwrap_or(path).into(),
        date,
        program,
        serial: serial(&header),
    }))
}
fn scan(root: &Path, mut seen: HashSet<Vec<u8>>) -> Result<Report, String> {
    let mut report = Report::default();
    let mut dirs = vec![root.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(v) => v,
            Err(e) if dir == root => {
                return Err(format!("ntvibe:openFolder {}. {e}", dir.display()));
            }
            Err(_) => {
                report.unreadable += 1;
                continue;
            }
        };
        for entry in entries {
            let Ok(entry) = entry else {
                report.unreadable += 1;
                continue;
            };
            let Ok(meta) = entry.metadata() else {
                report.unreadable += 1;
                continue;
            };
            if meta.is_symlink() {
                continue;
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    continue;
                }
            }
            let path = entry.path();
            if meta.is_dir() {
                if !matches!(
                    entry
                        .file_name()
                        .to_string_lossy()
                        .to_ascii_lowercase()
                        .as_str(),
                    "system volume information" | "$recycle.bin" | ".git" | "node_modules"
                ) {
                    dirs.push(path)
                }
            } else if meta.is_file()
                && path
                    .extension()
                    .is_some_and(|s| s.eq_ignore_ascii_case("csv"))
            {
                match inspect(&path, root, &mut seen) {
                    Ok(Some(c)) => report.files.push(c),
                    Err(_) => report.unreadable += 1,
                    _ => {}
                }
            }
        }
    }
    report
        .files
        .sort_by(|a, b| b.date.cmp(&a.date).then(a.path.cmp(&b.path)));
    Ok(report)
}

#[tauri::command]
pub async fn scan_csv(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    choose: bool,
) -> Result<Option<Report>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let inbox = app.state::<Inbox>();
        let (location, seen) = crate::run(app.state::<Database>(), |db| {
            let mut query = db
                .prepare("SELECT digest FROM csv_hashes UNION ALL SELECT digest FROM hidden_csv")?;
            Ok((
                inbox.location(db)?,
                query
                    .query_map([], |r| r.get(0))?
                    .collect::<rusqlite::Result<HashSet<Vec<u8>>>>()?,
            ))
        })?;
        let root = if choose {
            let Some(folder) = pick(&window)? else {
                return Ok(None);
            };
            folder
        } else {
            location.path.ok_or("ntvibe:folder")?
        };
        let report = scan(&root, seen)?;
        *inbox.candidates.lock().map_err(|e| e.to_string())? = report
            .files
            .iter()
            .map(|f| (f.key.clone(), root.join(&f.path)))
            .collect();
        Ok(Some(report))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn read_candidate(
    inbox: State<'_, Inbox>,
    key: String,
) -> Result<tauri::ipc::Response, String> {
    let path = inbox
        .candidates
        .lock()
        .map_err(|e| e.to_string())?
        .get(&key)
        .cloned()
        .ok_or("ntvibe:scan")?;
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    if hex(&Sha256::digest(&bytes)) != key {
        return Err("ntvibe:changed".into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}

pub(super) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[test]
fn nested_candidates_and_portable_location() {
    let db = Connection::open_in_memory().unwrap();
    let portable = Inbox::new(&db, "E:\\App".into()).unwrap();
    assert!(portable.location(&db).unwrap().auto);
    assert_eq!(portable.location(&db).unwrap().path, Some("E:\\App".into()));
    #[cfg(windows)]
    {
        portable.set(&db, Path::new("E:\\App\\Logs")).unwrap();
        let moved = Inbox::new(&db, "G:\\New".into()).unwrap();
        assert_eq!(
            moved.location(&db).unwrap().path,
            Some("G:\\New\\Logs".into())
        );
        portable.set(&db, Path::new("E:\\Burns")).unwrap();
        let next = Inbox::new(&db, "G:\\App".into()).unwrap();
        assert_eq!(next.location(&db).unwrap().path, Some("G:\\Burns".into()));
    }
    let root = std::env::temp_dir().join(format!("ntvibe-csv-{}", std::process::id()));
    fs::create_dir(&root).unwrap();
    let sub = root.join("NTLog");
    fs::create_dir(&sub).unwrap();
    let bytes = include_bytes!("../../public/sample.csv");
    fs::write(sub.join("one.CSV"), bytes).unwrap();
    fs::write(root.join("copy.csv"), bytes).unwrap();
    fs::write(root.join("other.csv"), "a;b;c").unwrap();
    let report = scan(&root, HashSet::new()).unwrap();
    assert_eq!(report.files.len(), 1);
    assert_eq!(report.files[0].serial.as_deref(), Some("900001"));
    assert!(
        scan(&root, HashSet::from([Sha256::digest(bytes).to_vec()]))
            .unwrap()
            .files
            .is_empty()
    );
    for path in [
        sub.join("one.CSV"),
        root.join("copy.csv"),
        root.join("other.csv"),
    ] {
        fs::remove_file(path).unwrap();
    }
    fs::remove_dir(sub).unwrap();
    fs::remove_dir(root).unwrap();
}
