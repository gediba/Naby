#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rusqlite::OptionalExtension;
use rusqlite::{Connection, params};
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use tauri::{Manager, State};

mod auto_tags;
#[cfg(test)]
mod database_tests;
mod inbox;
mod merge;
mod restore;
mod schema;

use schema::initialize;

type Database = Mutex<Connection>;

fn serial(csv: &[u8]) -> Option<String> {
    String::from_utf8_lossy(&csv[..csv.len().min(8192)])
        .lines()
        .find_map(|line| {
            let mut fields = line.split(';').map(|s| s.trim().trim_matches('"').trim());
            fields.next()?;
            if !fields.next()?.eq_ignore_ascii_case("Furnace-SN") {
                return None;
            }
            let sn = fields.next()?;
            (!sn.is_empty() && sn != "-" && sn != "0").then(|| sn.to_ascii_uppercase())
        })
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Profile {
    id: i64,
    name: String,
    serial: Option<String>,
}

#[tauri::command]
fn populated_kiln(db: State<Database>, kiln: i64) -> Result<Option<i64>, String> {
    run(db, |db| {
        db.query_row("SELECT kiln_id FROM firings WHERE NOT EXISTS(SELECT 1 FROM firings WHERE kiln_id=?1) ORDER BY opened DESC LIMIT 1",[kiln],|row|row.get(0)).optional()
    })
}

#[tauri::command]
fn kilns(db: State<Database>) -> Result<Vec<Profile>, String> {
    run(db, |db| {
        let mut stmt = db.prepare("SELECT id,name,serial FROM kilns ORDER BY id")?;
        stmt.query_map([], |r| {
            Ok(Profile {
                id: r.get(0)?,
                name: r.get(1)?,
                serial: r.get(2)?,
            })
        })?
        .collect()
    })
}

fn remove_profile(db: &mut Connection, kiln: i64, name: &str, count: i64) -> rusqlite::Result<i64> {
    let tx = db.transaction()?;
    let next: Option<i64> =
        tx.query_row("SELECT min(id) FROM kilns WHERE id<>?1", [kiln], |r| {
            r.get(0)
        })?;
    let next_id = next.unwrap_or(0);
    if tx.execute("DELETE FROM firings WHERE kiln_id=?1", [kiln])? as i64 != count {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    }
    tx.execute("DELETE FROM preferences WHERE id=?1", [kiln])?;
    tx.execute("DELETE FROM comparison_colors WHERE id=?1", [kiln])?;
    tx.execute("DELETE FROM tag_colors WHERE kiln_id=?1", [kiln])?;
    if tx.execute(
        "DELETE FROM kilns WHERE id=?1 AND name=?2 COLLATE BINARY",
        params![kiln, name],
    )? != 1
    {
        return Err(rusqlite::Error::QueryReturnedNoRows);
    }
    tx.commit()?;
    Ok(next_id)
}

#[tauri::command]
fn delete_kiln(db: State<Database>, kiln: i64, name: String, count: i64) -> Result<i64, String> {
    run(db, |db| remove_profile(db, kiln, &name, count))
}

#[tauri::command]
fn save_kiln(
    db: State<Database>,
    profile: Profile,
    power: f64,
    cents: Option<f64>,
) -> Result<i64, String> {
    run(db, |db| {
        let tx = db.transaction()?;
        let p = &profile;
        let id = if p.id == 0 {
            tx.execute(
                "INSERT INTO kilns(name,serial) VALUES(?1,?2)",
                params![p.name, p.serial],
            )?;
            let id = tx.last_insert_rowid();
            tx.execute(
                "INSERT INTO preferences(id,rated_kw,configured,cents) VALUES(?1,?2,0,?3)",
                params![id, power, cents],
            )?;
            id
        } else {
            tx.execute(
                "UPDATE kilns SET name=?1,serial=?2 WHERE id=?3",
                params![p.name, p.serial, p.id],
            )?;
            p.id
        };
        tx.commit()?;
        Ok(id)
    })
}

fn index_csv(db: &Connection, id: i64, digest: &[u8]) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO csv_hashes(firing_id,digest,kiln_id) SELECT id,?2,kiln_id FROM firings WHERE id=?1",
        params![id, digest],
    )?;
    Ok(())
}

fn save(db: &Connection, kiln: i64, filename: &str, csv: &[u8]) -> rusqlite::Result<(i64, bool)> {
    let digest = Sha256::digest(csv);
    let existing = db
        .query_row(
            "SELECT firing_id FROM csv_hashes WHERE digest=?1 AND kiln_id=?2",
            params![&digest[..], kiln],
            |r| r.get::<_, i64>(0),
        )
        .optional()?;
    db.execute("DELETE FROM hidden_csv WHERE digest=?1", [&digest[..]])?;
    if let Some(id) = existing {
        db.execute(
            "UPDATE firings SET opened=(SELECT max(opened)+1 FROM firings) WHERE id=?1",
            [id],
        )?;
        return Ok((id, false));
    }
    let id=db.query_row("INSERT INTO firings(kiln_id,filename,csv,opened) VALUES (?3,?1,?2,(SELECT coalesce(max(opened),0)+1 FROM firings)) RETURNING id",params![filename,csv,kiln],|r|r.get(0))?;
    index_csv(db, id, &digest)?;
    Ok((id, true))
}

#[cfg(test)]
fn latest(db: &Connection) -> rusqlite::Result<Option<(String, Vec<u8>)>> {
    db.query_row(
        "SELECT filename,csv FROM firings ORDER BY opened DESC LIMIT 1",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
}

fn run<T>(
    db: State<Database>,
    action: impl FnOnce(&mut Connection) -> rusqlite::Result<T>,
) -> Result<T, String> {
    let mut conn = db.lock().map_err(|e| e.to_string())?;
    action(&mut conn).map_err(|e| e.to_string())
}

fn assign_serial(
    db: &Connection,
    kiln: i64,
    csv: &[u8],
    requested: Option<String>,
) -> rusqlite::Result<Option<String>> {
    let Some(sn) = requested else { return Ok(None) };
    if serial(csv).as_ref() != Some(&sn) {
        return Ok(None);
    }
    let changed = db.execute(
        "UPDATE OR IGNORE kilns SET serial=?1 WHERE id=?2 AND serial IS NULL",
        params![sn, kiln],
    )?;
    Ok((changed == 1).then_some(sn))
}

fn import_target(tx: &Connection, kiln: i64, name: Option<String>) -> rusqlite::Result<i64> {
    if kiln != 0 {
        return Ok(kiln);
    }
    let name = name.ok_or(rusqlite::Error::InvalidQuery)?;
    tx.query_row(
        "INSERT INTO kilns(name) SELECT ?1 WHERE NOT EXISTS(SELECT 1 FROM kilns) RETURNING id",
        [name],
        |r| r.get(0),
    )
}

#[tauri::command]
fn save_firing(
    db: State<Database>,
    kiln: i64,
    bind_sn: Option<String>,
    first_name: Option<String>,
    filename: String,
    csv: Vec<u8>,
    info: String,
) -> Result<(i64, bool, Option<String>, i64), String> {
    run(db, |db| {
        let tx = db.transaction()?;
        let kiln = import_target(&tx, kiln, first_name)?;
        let (id, added) = save(&tx, kiln, &filename, &csv)?;
        let info = if added {
            auto_tags::assign(&tx, kiln, id, &csv, info)?
        } else {
            info
        };
        tx.execute(
            "INSERT OR IGNORE INTO details VALUES (?1,?2)",
            params![id, info],
        )?;
        let bound = assign_serial(&tx, kiln, &csv, bind_sn)?;
        tx.commit()?;
        Ok((id, added, bound, kiln))
    })
}

#[tauri::command]
fn history(db: State<Database>, kiln: i64) -> Result<Vec<(i64, Option<String>)>, String> {
    run(db, |db| {
        let mut stmt=db.prepare("SELECT f.id,d.info FROM firings f LEFT JOIN details d ON f.id=d.id WHERE f.kiln_id=?1 ORDER BY f.opened DESC")?;
        stmt.query_map([kiln], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect()
    })
}

#[tauri::command]
fn read_firing(
    db: State<Database>,
    kiln: i64,
    id: i64,
    activate: bool,
) -> Result<(String, Vec<u8>), String> {
    run(db, |db| {
        let data = db.query_row(
            "SELECT filename,csv FROM firings WHERE id=?1 AND kiln_id=?2",
            [id, kiln],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if activate {
            db.execute(
                "UPDATE firings SET opened=(SELECT max(opened)+1 FROM firings) WHERE id=?1",
                [id],
            )?;
        }
        Ok(data)
    })
}

#[tauri::command]
fn edit_firing(db: State<Database>, kiln: i64, id: i64, info: String) -> Result<(), String> {
    run(db, |db| {
        db.execute(
            "INSERT OR REPLACE INTO details SELECT id,?2 FROM firings WHERE id=?1 AND kiln_id=?3",
            params![id, info, kiln],
        )
        .map(|_| ())
    })
}

#[tauri::command]
fn delete_firing(db: State<Database>, kiln: i64, id: i64) -> Result<(), String> {
    run(db, |db| forget_firing(db, kiln, id))
}

fn forget_firing(db: &mut Connection, kiln: i64, id: i64) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    // Keep one undo snapshot on this connection only, outside the backup database.
    tx.execute_batch("DROP TABLE IF EXISTS temp.undo_firing")?;
    tx.execute(
        "CREATE TEMP TABLE undo_firing AS
        SELECT f.id,f.kiln_id,f.filename,f.csv,f.opened,d.info,h.digest,b.deleted
        FROM firings f JOIN csv_hashes h ON h.firing_id=f.id
        LEFT JOIN details d ON d.id=f.id LEFT JOIN hidden_csv b ON b.digest=h.digest
        WHERE f.id=?1 AND f.kiln_id=?2",
        [id, kiln],
    )?;
    tx.query_row("SELECT 1 FROM temp.undo_firing", [], |_| Ok(()))?;
    tx.execute("INSERT OR REPLACE INTO hidden_csv SELECT digest,1 FROM csv_hashes WHERE firing_id=?1 AND kiln_id=?2", [id,kiln])?;
    let header: Vec<u8> =
        tx.query_row("SELECT substr(csv,1,8192) FROM temp.undo_firing", [], |r| {
            r.get(0)
        })?;
    tx.execute("INSERT OR REPLACE INTO hidden_info SELECT digest,filename,?1,CASE WHEN json_valid(info) THEN coalesce(json_extract(info,'$.date'),'') ELSE '' END FROM temp.undo_firing",[serial(&header)])?;
    tx.execute("DELETE FROM firings WHERE id=?1 AND kiln_id=?2", [id, kiln])?;
    tx.commit()
}

#[tauri::command]
fn finish_deletion(db: State<Database>, kiln: i64, id: i64, undo: bool) -> Result<(), String> {
    run(db, |db| resolve_deletion(db, kiln, id, undo))
}

fn resolve_deletion(db: &mut Connection, kiln: i64, id: i64, undo: bool) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    tx.query_row(
        "SELECT 1 FROM temp.undo_firing WHERE id=?1 AND kiln_id=?2",
        [id, kiln],
        |_| Ok(()),
    )?;
    if undo {
        tx.execute_batch("INSERT INTO firings(id,kiln_id,filename,csv,opened)
            SELECT id,kiln_id,filename,csv,opened FROM temp.undo_firing;
            INSERT INTO details(id,info) SELECT id,info FROM temp.undo_firing WHERE info IS NOT NULL;
            INSERT INTO csv_hashes(firing_id,kiln_id,digest) SELECT id,kiln_id,digest FROM temp.undo_firing;
            DELETE FROM hidden_csv WHERE digest IN (SELECT digest FROM temp.undo_firing);
            INSERT INTO hidden_csv(digest,deleted) SELECT digest,deleted FROM temp.undo_firing WHERE deleted IS NOT NULL;")?;
    }
    tx.execute_batch("DROP TABLE temp.undo_firing")?;
    tx.commit()
}

#[tauri::command]
fn csv_status(
    db: State<Database>,
    request: tauri::ipc::Request<'_>,
) -> Result<(String, Option<bool>, Option<String>), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("ntvibe:csv".into());
    };
    let digest = Sha256::digest(bytes);
    run(db, |db| {
        let deleted = db
            .query_row(
                "SELECT deleted FROM hidden_csv WHERE digest=?1",
                [&digest[..]],
                |r| r.get(0),
            )
            .optional()?;
        Ok((inbox::hex(&digest), deleted, serial(bytes)))
    })
}

fn csv_digest(key: &str) -> rusqlite::Result<Vec<u8>> {
    if key.len() != 64 || !key.is_ascii() {
        return Err(rusqlite::Error::InvalidQuery);
    }
    (0..64)
        .step_by(2)
        .map(|i| u8::from_str_radix(&key[i..i + 2], 16).map_err(|_| rusqlite::Error::InvalidQuery))
        .collect()
}

#[derive(serde::Deserialize)]
struct HiddenInfo {
    key: String,
    name: String,
    serial: Option<String>,
    date: String,
}

fn remember_ignored(db: &mut Connection, files: Vec<HiddenInfo>) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    for f in files {
        let digest = csv_digest(&f.key)?;
        tx.execute("INSERT OR IGNORE INTO hidden_csv VALUES(?1,0)", [&digest])?;
        tx.execute(
            "INSERT OR IGNORE INTO hidden_info VALUES(?1,?2,?3,?4)",
            params![digest, f.name, f.serial, f.date],
        )?;
    }
    tx.commit()
}

#[tauri::command]
fn ignore_csv(db: State<Database>, files: Vec<HiddenInfo>) -> Result<(), String> {
    run(db, |db| remember_ignored(db, files))
}

fn clear_hidden(db: &mut Connection, keys: Vec<String>) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    for key in keys {
        tx.execute(
            "DELETE FROM hidden_csv WHERE digest=?1",
            [csv_digest(&key)?],
        )?;
    }
    tx.commit()
}

#[tauri::command]
fn allow_csv(db: State<Database>, keys: Vec<String>) -> Result<(), String> {
    run(db, |db| clear_hidden(db, keys))
}

#[derive(serde::Serialize)]
struct ImportRow {
    key: String,
    name: String,
    serial: Option<String>,
    date: String,
    kiln: Option<i64>,
    id: Option<i64>,
    deleted: Option<bool>,
}

fn import_rows(db: &Connection) -> rusqlite::Result<Vec<ImportRow>> {
    db.prepare("SELECT hex(h.digest),f.filename,substr(f.csv,1,8192),CASE WHEN json_valid(d.info) THEN json_extract(d.info,'$.date') END,f.kiln_id,f.id,NULL,NULL
        FROM firings f JOIN csv_hashes h ON h.firing_id=f.id LEFT JOIN details d ON d.id=f.id
        UNION ALL SELECT hex(b.digest),i.filename,NULL,i.stamp,NULL,NULL,b.deleted,i.serial
        FROM hidden_csv b LEFT JOIN hidden_info i ON i.digest=b.digest ORDER BY 4 DESC")?
        .query_map([],|r|Ok(ImportRow{
            key:r.get(0)?,name:r.get::<_,Option<String>>(1)?.unwrap_or_default(),
            serial:match r.get::<_,Option<Vec<u8>>>(2)?{Some(bytes)=>serial(&bytes),None=>r.get(7)?},
            date:r.get::<_,Option<String>>(3)?.unwrap_or_default(),kiln:r.get(4)?,id:r.get(5)?,deleted:r.get(6)?
        }))?.collect()
}

#[tauri::command]
fn import_history(db: State<Database>) -> Result<Vec<ImportRow>, String> {
    run(db, |db| import_rows(db))
}

type Colors = std::collections::BTreeMap<String, String>;

fn preferences(db: &Connection, kiln: i64) -> rusqlite::Result<(Colors, bool, Option<f64>)> {
    let colors = db
        .prepare("SELECT tag,color FROM tag_colors WHERE kiln_id=?1")?
        .query_map([kiln], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<Colors>>()?;
    let (configured, rate) = db
        .query_row(
            "SELECT configured,cents FROM preferences WHERE id=?1",
            [kiln],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .unwrap_or((false, None));
    Ok((colors, configured, rate))
}

#[tauri::command]
fn get_settings(
    kiln: i64,
    db: State<Database>,
) -> Result<
    (
        Colors,
        bool,
        Option<f64>,
        Vec<String>,
        Option<[String; 2]>,
        f64,
        bool,
        bool,
    ),
    String,
> {
    run(db, |db| {
        let (colors, initialized, cents) = preferences(db, kiln)?;
        let types = db
            .prepare("SELECT tag FROM tag_colors WHERE is_type=1 AND kiln_id=?1")?
            .query_map([kiln], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        let palette = db
            .query_row(
                "SELECT a,b FROM comparison_colors WHERE id=?1",
                [kiln],
                |row| Ok([row.get(0)?, row.get(1)?]),
            )
            .optional()?;
        let rated_kw = db
            .query_row(
                "SELECT rated_kw FROM preferences WHERE id=?1",
                [kiln],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or(9.0);
        Ok((
            colors,
            initialized,
            cents,
            types,
            palette,
            rated_kw,
            auto_tags::enabled(db, kiln)?,
            db.query_row(
                "SELECT mixed_types FROM preferences WHERE id=?1",
                [kiln],
                |r| r.get(0),
            )
            .optional()?
            .unwrap_or(false),
        ))
    })
}

fn apply_settings(
    db: &mut Connection,
    kiln: i64,
    colors: Colors,
    cents: Option<f64>,
    updates: Vec<(i64, String)>,
    types: Vec<String>,
    palette: [String; 2],
    rated_kw: f64,
    auto_tags: bool,
    mixed_types: bool,
) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    tx.execute(
        "INSERT OR REPLACE INTO preferences(id,cents,rated_kw,auto_tags,mixed_types) VALUES (?3,?1,?2,?4,?5)",
        params![cents, rated_kw, kiln, auto_tags,mixed_types],
    )?;
    tx.execute(
        "INSERT OR REPLACE INTO comparison_colors VALUES (?3,?1,?2)",
        params![palette[0], palette[1], kiln],
    )?;
    tx.execute("DELETE FROM tag_colors WHERE kiln_id=?1", [kiln])?;
    for (tag, color) in colors {
        tx.execute(
            "INSERT INTO tag_colors(tag,color,is_type,kiln_id) VALUES (?1,?2,?3,?4)",
            params![tag, color, types.contains(&tag), kiln],
        )?;
    }
    for (id, info) in updates {
        if tx.execute("UPDATE details SET info=?2 WHERE id=?1 AND id IN (SELECT id FROM firings WHERE kiln_id=?3)", params![id, info,kiln])? != 1 {
            return Err(rusqlite::Error::QueryReturnedNoRows);
        }
    }
    tx.commit()
}

#[tauri::command]
fn save_settings(
    db: State<Database>,
    kiln: i64,
    colors: Colors,
    cents: Option<f64>,
    updates: Vec<(i64, String)>,
    types: Vec<String>,
    palette: [String; 2],
    rated_kw: f64,
    auto_tags: bool,
    mixed_types: bool,
) -> Result<(), String> {
    run(db, |db| {
        apply_settings(
            db,
            kiln,
            colors,
            cents,
            updates,
            types,
            palette,
            rated_kw,
            auto_tags,
            mixed_types,
        )
    })
}

fn write_backup(db: &Connection, path: &std::path::Path) -> Result<(), String> {
    std::fs::File::create_new(path).map_err(|e| e.to_string())?;
    let copy = || -> rusqlite::Result<()> {
        db.backup("main", path, None)?;
        let check = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        restore::validate(&check, false)
    };
    if let Err(e) = copy() {
        let _ = std::fs::remove_file(path);
        return Err(e.to_string());
    }
    Ok(())
}

fn snapshot(conn: &Connection, path: &std::path::Path) -> Result<String, String> {
    write_backup(conn, path)?;
    Ok(path.display().to_string())
}

#[tauri::command]
async fn backup_database(
    window: tauri::WebviewWindow,
    title: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = restore::destination(&window, &title)? else {
            return Ok(None);
        };
        let db = window.state::<Database>();
        let conn = db.lock().map_err(|e| e.to_string())?;
        snapshot(&conn, &path).map(Some)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn language(db: State<Database>, value: Option<String>) -> Result<String, String> {
    run(db, |db| {
        if let Some(value) = value {
            db.execute("INSERT OR REPLACE INTO ui_language VALUES (1,?1)", [value])?;
        }
        db.query_row(
            "SELECT COALESCE((SELECT lang FROM ui_language WHERE id=1),'lt')",
            [],
            |row| row.get(0),
        )
    })
}

#[tauri::command]
fn remember_kiln(db: State<Database>, kiln: i64) -> Result<(), String> {
    run(db, |c| {
        c.execute(
            "INSERT OR REPLACE INTO ui_kiln SELECT 1,id FROM kilns WHERE id=?1",
            [kiln],
        )?;
        Ok(())
    })
}

#[tauri::command]
fn app_info(db: State<Database>) -> Result<(String, String, Option<i64>), String> {
    run(db, |c| {
        Ok((
            env!("CARGO_PKG_VERSION").to_owned(),
            c.path().unwrap_or_default().to_owned(),
            c.query_row("SELECT kiln FROM ui_kiln WHERE id=1", [], |row| row.get(0))
                .optional()?,
        ))
    })
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let exe = std::env::current_exe()?;
            let root = exe.parent().ok_or("Missing executable directory")?.to_path_buf();
            let conn = Connection::open(root.join("Naby.db"))?;
            conn.execute_batch("PRAGMA journal_mode=DELETE; PRAGMA synchronous=EXTRA;
                CREATE TABLE IF NOT EXISTS ui_kiln(id INTEGER PRIMARY KEY CHECK(id=1),kiln INTEGER NOT NULL);")?;
            initialize(&conn)?;
            conn.execute_batch("CREATE TABLE IF NOT EXISTS ui_language(id INTEGER PRIMARY KEY CHECK(id=1),lang TEXT NOT NULL CHECK(lang IN ('lt','en')))")?;
            app.manage(inbox::Inbox::new(&conn, root)?);
            app.manage(Mutex::new(conn));
            app.manage(restore::Pending::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            remember_kiln,app_info,restore::export_png,
            language,
            kilns,
            inbox::csv_location,
            inbox::choose_csv_folder,
            inbox::auto_csv,
            populated_kiln,
            ignore_csv,
            allow_csv,
            import_history,
            csv_status,
            inbox::scan_csv,
            inbox::read_candidate,
            save_kiln,
            delete_kiln,
            backup_database,
            restore::preview_backup,
            restore::cancel_restore,
            restore::restore_database,
            save_firing,
            history,
            read_firing,
            edit_firing,
            delete_firing,
            finish_deletion,
            get_settings,
            save_settings
        ])
        .run(tauri::generate_context!())
        .expect("Naby startup failed");
}
