use super::{Database, initialize, snapshot};
use rusqlite::{
    Connection, OpenFlags,
    backup::{Backup, StepResult},
    params_from_iter,
    types::Value,
};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Manager, State};

#[cfg(windows)]
fn choose(
    window: &tauri::WebviewWindow,
    folder: &Path,
    save_as: Option<&str>,
    title: &str,
) -> Result<Option<PathBuf>, String> {
    use std::{
        ffi::OsString,
        os::windows::ffi::{OsStrExt, OsStringExt},
    };
    use windows_sys::Win32::UI::Controls::Dialogs::*;
    let mut buffer = vec![0u16; 32768];
    let dir: Vec<u16> = folder.as_os_str().encode_wide().chain([0]).collect();
    let png = save_as.is_some_and(|s| s.ends_with(".png"));
    let filter: Vec<u16> = (if png {
        "PNG (*.png)\0*.png\0\0"
    } else {
        "Naby (*.db)\0*.db\0\0"
    })
    .encode_utf16()
    .collect();
    let extension: Vec<u16> = (if png { "png\0" } else { "db\0" })
        .encode_utf16()
        .collect();
    if let Some(name) = save_as {
        for (slot, ch) in buffer.iter_mut().zip(name.encode_utf16()) {
            *slot = ch;
        }
    }
    let title: Vec<u16> = title.encode_utf16().chain([0]).collect();
    let mut dialog = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: window.hwnd().map_err(|e| e.to_string())?.0,
        lpstrFile: buffer.as_mut_ptr(),
        nMaxFile: buffer.len() as u32,
        lpstrFilter: filter.as_ptr(),
        lpstrInitialDir: dir.as_ptr(),
        lpstrTitle: title.as_ptr(),
        lpstrDefExt: extension.as_ptr(),
        Flags: (if save_as.is_some() {
            OFN_NOTESTFILECREATE | if png { OFN_OVERWRITEPROMPT } else { 0 }
        } else {
            OFN_FILEMUSTEXIST
        }) | OFN_PATHMUSTEXIST
            | OFN_NOCHANGEDIR
            | OFN_HIDEREADONLY
            | OFN_EXPLORER,
        ..Default::default()
    };
    // The synchronous picker borrows the owner and UTF-16 buffers until it returns.
    if unsafe {
        if save_as.is_some() {
            GetSaveFileNameW(&mut dialog)
        } else {
            GetOpenFileNameW(&mut dialog)
        }
    } == 0
    {
        let code = unsafe { CommDlgExtendedError() };
        return if code == 0 {
            Ok(None)
        } else {
            Err(format!("ntvibe:pickFile ({code})"))
        };
    }
    let end = buffer.iter().position(|v| *v == 0).unwrap_or(buffer.len());
    Ok(Some(OsString::from_wide(&buffer[..end]).into()))
}
#[cfg(not(windows))]
fn choose(
    _: &tauri::WebviewWindow,
    _: &Path,
    _: Option<&str>,
    _: &str,
) -> Result<Option<PathBuf>, String> {
    Err("ntvibe:windows".into())
}

#[tauri::command]
pub async fn export_png(
    window: tauri::WebviewWindow,
    title: String,
    filename: String,
    bytes: Vec<u8>,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !bytes.starts_with(b"\x89PNG\r\n\x1a\n")
            || !filename.ends_with(".png")
            || filename.contains(['/', '\\', ':', '\0'])
        {
            return Err("PNG".into());
        }
        let folder = window
            .path()
            .picture_dir()
            .or_else(|_| window.path().download_dir())
            .map_err(|e| e.to_string())?;
        let Some(path) = choose(&window, &folder, Some(&filename), &title)? else {
            return Ok(false);
        };
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("png"))
        {
            return Err("PNG".into());
        }
        std::fs::write(path, bytes).map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn destination(window: &tauri::WebviewWindow, title: &str) -> Result<Option<PathBuf>, String> {
    let folder = window.path().download_dir().map_err(|e| e.to_string())?;
    let stamp: String = Connection::open_in_memory()
        .and_then(|db| {
            db.query_row(
                "SELECT strftime('%Y-%m-%d_%H-%M-%f','now','localtime')",
                [],
                |r| r.get(0),
            )
        })
        .map_err(|e| e.to_string())?;
    let Some(path) = choose(window, &folder, Some(&format!("Naby-{stamp}.db")), title)? else {
        return Ok(None);
    };
    if !path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("db"))
    {
        return Err("ntvibe:extension".into());
    }
    if path.exists() {
        return Err("ntvibe:exists".into());
    }
    Ok(Some(path))
}

#[derive(Default)]
pub struct Pending(Mutex<Option<Connection>>);
#[derive(serde::Serialize)]
pub struct Preview {
    path: String,
    profiles: Vec<crate::merge::Inventory>,
    current: Vec<crate::merge::Inventory>,
}

fn profiles(db: &Connection) -> rusqlite::Result<Vec<(String, i64)>> {
    db.prepare("SELECT k.name,count(f.id) FROM kilns k LEFT JOIN firings f ON f.kiln_id=k.id GROUP BY k.id ORDER BY k.id")?
        .query_map([],|r|Ok((r.get(0)?,r.get(1)?)))?.collect()
}

// Copy only application data, never schema definitions from a selected file.
const TABLES: [(&str, &str); 9] = [
    ("hidden_csv", "digest,deleted"),
    ("hidden_info", "digest,filename,serial,stamp"),
    ("kilns", "id,name,serial"),
    (
        "preferences",
        "id,cents,rated_kw,configured,auto_tags,mixed_types",
    ),
    ("comparison_colors", "id,a,b"),
    ("tag_colors", "kiln_id,tag,color,is_type"),
    ("firings", "id,filename,csv,opened,kiln_id"),
    ("details", "id,info"),
    ("csv_hashes", "firing_id,kiln_id,digest"),
];

fn stage(path: &Path) -> rusqlite::Result<Connection> {
    let source = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    source.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
    // Empty filename creates a private temporary SQLite file, removed on drop.
    let mut db = Connection::open("")?;
    db.execute_batch("PRAGMA trusted_schema=OFF;")?;
    if !matches!(Backup::new(&source, &mut db)?.step(-1)?, StepResult::Done) {
        return Err(rusqlite::Error::InvalidQuery);
    }
    validate(&db, true)?;
    Ok(db)
}

// A new snapshot must pass the same checks as a file selected for restore.
// Only the disposable staging database may be migrated.
pub(super) fn validate(db: &Connection, migrate: bool) -> rusqlite::Result<()> {
    let invalid = rusqlite::Error::InvalidQuery;
    let check: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if check!="ok" || db.query_row("SELECT count(*) FROM sqlite_schema WHERE type IN ('trigger','view') OR upper(sql) LIKE 'CREATE VIRTUAL%'",[],|r|r.get::<_,i64>(0))?!=0{
        return Err(invalid);
    }
    db.prepare("SELECT id,filename,csv,opened FROM firings")?;
    let modern = db
        .prepare("SELECT * FROM firings")?
        .column_names()
        .contains(&"kiln_id");
    for (table, cols) in TABLES {
        if migrate && matches!(table, "hidden_csv" | "hidden_info") {
            continue;
        }
        if modern || table == "details" || table == "csv_hashes" {
            db.prepare(&format!("SELECT * FROM {table}"))?;
        }
        if modern {
            let cols = if migrate && table == "preferences" {
                "id,cents,rated_kw,configured"
            } else {
                cols
            };
            db.prepare(&format!("SELECT {cols} FROM {table}"))?;
        }
    }
    if db.query_row("SELECT EXISTS(SELECT 1 FROM firings f LEFT JOIN csv_hashes h ON h.firing_id=f.id WHERE h.digest IS NULL)",[],|r|r.get::<_,bool>(0))?{
        return Err(invalid);
    }
    if migrate {
        initialize(db)?;
    }
    if db.prepare("PRAGMA foreign_key_check")?.exists([])?
        || db.prepare("SELECT 1 FROM firings f LEFT JOIN kilns k ON f.kiln_id=k.id JOIN csv_hashes h ON h.firing_id=f.id WHERE k.id IS NULL OR h.kiln_id<>f.kiln_id")?.exists([])?{
        return Err(invalid);
    }
    {
        let mut stmt=db.prepare("SELECT f.csv,h.digest,d.info FROM firings f JOIN csv_hashes h ON f.id=h.firing_id LEFT JOIN details d ON f.id=d.id")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let csv = row
                .get_ref(0)?
                .as_blob()
                .map_err(|_| rusqlite::Error::InvalidQuery)?;
            if Sha256::digest(csv)[..] != row.get::<_, Vec<u8>>(1)?[..]
                || !(csv.starts_with(b"9;") || csv.windows(3).any(|s| s == b"\n9;"))
            {
                return Err(invalid);
            }
            if let Some(info) = row.get::<_, Option<String>>(2)? {
                let meta: serde_json::Value =
                    serde_json::from_str(&info).map_err(|_| rusqlite::Error::InvalidQuery)?;
                if !meta["name"].is_string()
                    || !meta["date"].is_string()
                    || !meta["tags"]
                        .as_array()
                        .is_some_and(|tags| tags.iter().all(|t| t.is_string()))
                    || !meta["energy"].is_number()
                    || !meta["temp"].is_number()
                {
                    return Err(invalid);
                }
            }
        }
    }
    Ok(())
}

fn replace(live: &mut Connection, source: &Connection) -> rusqlite::Result<()> {
    let tx = live.transaction()?;
    for (table, _) in TABLES.iter().rev() {
        tx.execute(&format!("DELETE FROM {table}"), [])?;
    }
    for (table, cols) in TABLES {
        let mut select = source.prepare(&format!("SELECT {cols} FROM {table}"))?;
        let n = select.column_count();
        let marks = vec!["?"; n].join(",");
        let mut insert = tx.prepare(&format!("INSERT INTO {table}({cols}) VALUES({marks})"))?;
        let mut rows = select.query([])?;
        while let Some(row) = rows.next()? {
            let values = (0..n)
                .map(|i| row.get::<_, Value>(i))
                .collect::<rusqlite::Result<Vec<_>>>()?;
            insert.execute(params_from_iter(values))?;
        }
    }
    tx.commit()
}

#[tauri::command]
pub async fn preview_backup(
    window: tauri::WebviewWindow,
    title: String,
) -> Result<Option<Preview>, String> {
    let folder = window.path().download_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let pending = window.state::<Pending>();
        let mut slot = pending.0.lock().map_err(|e| e.to_string())?;
        *slot = None;
        let Some(path) = choose(&window, &folder, None, &title)? else {
            return Ok(None);
        };
        let staged = stage(&path).map_err(|_| "ntvibe:invalid")?;
        let db = window.state::<Database>();
        let live = db.lock().map_err(|e| e.to_string())?;
        let preview = Preview {
            path: path.display().to_string(),
            profiles: crate::merge::inventory(&staged).map_err(|e| e.to_string())?,
            current: crate::merge::inventory(&live).map_err(|e| e.to_string())?,
        };
        *slot = Some(staged);
        Ok(Some(preview))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn cancel_restore(pending: State<Pending>) -> Result<(), String> {
    *pending.0.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum Action {
    Merge { targets: Vec<(i64, Option<i64>)> },
    Replace,
}
#[tauri::command]
pub async fn restore_database(
    window: tauri::WebviewWindow,
    title: String,
    keep_current: bool,
    action: Action,
) -> Result<(Option<String>, Option<crate::merge::Summary>), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = if keep_current {
            Some(destination(&window, &title)?.ok_or("ntvibe:cancelled")?)
        } else {
            None
        };
        let pending = window.state::<Pending>();
        let mut slot = pending.0.lock().map_err(|e| e.to_string())?;
        let staged = slot.as_ref().ok_or("ntvibe:again")?;
        let db = window.state::<Database>();
        let mut live = db.lock().map_err(|e| e.to_string())?;
        let saved = if let Some(path) = path {
            Some(snapshot(&live, &path).map_err(|e| format!("ntvibe:failed {e}"))?)
        } else {
            None
        };
        let summary = match action {
            Action::Replace => replace(&mut live, staged).map(|_| None),
            Action::Merge { targets } => {
                crate::merge::merge(&mut live, staged, targets.into_iter().collect()).map(Some)
            }
        }
        .map_err(|e| format!("ntvibe:unchanged {e}"))?;
        *slot = None;
        Ok((saved, summary))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::{save, write_backup};
    fn temp(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!("kilnlog-{}-{label}.db", std::process::id()))
    }
    #[test]
    fn full_roundtrip_and_rollback() {
        let path = temp("full");
        let mut live = Connection::open_in_memory().unwrap();
        crate::database_tests::with_profile(&live);
        live.execute_batch(
            "INSERT INTO kilns(name,serial) VALUES('Antra','42');
            INSERT INTO preferences VALUES(2,25.5,12,1,0,1);
            INSERT INTO comparison_colors VALUES(2,'blue','red');
            INSERT INTO tag_colors VALUES(2,'glaze','blue',1);",
        )
        .unwrap();
        let data = include_bytes!("../../public/sample.csv");
        save(&live, 2, "sample.csv", data).unwrap();
        let info = r#"{"name":"Test","date":"2026-01-01","temp":955,"energy":40,"comment":"OK","tags":["glaze"]}"#;
        live.execute("INSERT INTO details VALUES(1,?1)", [info])
            .unwrap();
        live.execute("INSERT INTO hidden_csv VALUES(zeroblob(32),1)", [])
            .unwrap();
        write_backup(&live, &path).unwrap();
        let staged = stage(&path).unwrap();
        assert_eq!(
            profiles(&staged).unwrap(),
            vec![("Krosnis 1".into(), 0), ("Antra".into(), 1)]
        );
        live.execute_batch("DELETE FROM hidden_csv;DELETE FROM firings;UPDATE kilns SET name='Other' WHERE id=2;
          CREATE TRIGGER reject_insert BEFORE INSERT ON details BEGIN SELECT RAISE(ABORT,'test'); END;").unwrap();
        assert!(replace(&mut live, &staged).is_err());
        assert_eq!(profiles(&live).unwrap()[1], ("Other".into(), 0));
        live.execute_batch("DROP TRIGGER reject_insert").unwrap();
        replace(&mut live, &staged).unwrap();
        assert!(
            live.prepare("SELECT 1 FROM hidden_csv WHERE deleted=1")
                .unwrap()
                .exists([])
                .unwrap()
        );
        assert_eq!(profiles(&live).unwrap(), profiles(&staged).unwrap());
        assert_eq!(crate::latest(&live).unwrap().unwrap().1, data);
        assert_eq!(
            live.query_row("SELECT info FROM details", [], |r| r.get::<_, String>(0))
                .unwrap(),
            info
        );
        assert!(
            live.prepare("SELECT 1 FROM preferences WHERE id=2 AND mixed_types=1")
                .unwrap()
                .exists([])
                .unwrap()
        );
        assert!(!crate::auto_tags::enabled(&live, 2).unwrap());
        assert_eq!(crate::preferences(&live, 2).unwrap().2, Some(25.5));
        assert_eq!(
            live.query_row("SELECT b FROM comparison_colors", [], |r| r
                .get::<_, String>(0))
                .unwrap(),
            "red"
        );
        assert_eq!(save(&live, 2, "again.csv", data).unwrap(), (1, false));
        let bad = Connection::open(&path).unwrap();
        bad.execute("UPDATE firings SET csv=x'01'", []).unwrap();
        drop(bad);
        assert!(stage(&path).is_err());
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn reject_other_files_and_accept_legacy() {
        let path = temp("legacy");
        std::fs::write(&path, b"not sqlite").unwrap();
        assert!(stage(&path).is_err());
        std::fs::remove_file(&path).unwrap();
        let db = Connection::open(&path).unwrap();
        db.execute_batch("CREATE TABLE unrelated(a TEXT)").unwrap();
        assert!(stage(&path).is_err());
        db.execute_batch(
            "DROP TABLE unrelated;
            CREATE TABLE firings(id INTEGER PRIMARY KEY,filename TEXT,csv BLOB,opened INTEGER);
            CREATE TABLE details(id INTEGER PRIMARY KEY,info TEXT);
            CREATE TABLE csv_hashes(firing_id INTEGER PRIMARY KEY,digest BLOB);
            CREATE TABLE preferences(id INTEGER PRIMARY KEY,cents REAL);
            INSERT INTO preferences VALUES(1,30);",
        )
        .unwrap();
        let migrated = stage(&path).unwrap();
        assert_eq!(crate::preferences(&migrated, 1).unwrap().2, Some(30.));
        assert!(db.prepare("SELECT * FROM kilns").is_err());
        drop(db);
        std::fs::remove_file(path).unwrap();
    }
}
