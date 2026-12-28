use rusqlite::{Connection, OptionalExtension, Result, params};
use serde_json::Value;

pub fn initialize(db: &Connection) -> Result<()> {
    if !db
        .prepare("SELECT * FROM preferences")?
        .column_names()
        .contains(&"auto_tags")
    {
        db.execute_batch("ALTER TABLE preferences ADD COLUMN auto_tags INTEGER NOT NULL DEFAULT 1 CHECK(auto_tags IN (0,1))")?;
    }
    // Derived from original CSV headers. Restores rebuild this cache on demand.
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS program_names(
        id INTEGER PRIMARY KEY REFERENCES firings(id) ON DELETE CASCADE,
        name TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS by_program ON program_names(name);",
    )
}

pub fn enabled(db: &Connection, kiln: i64) -> Result<bool> {
    Ok(db
        .query_row(
            "SELECT auto_tags FROM preferences WHERE id=?1",
            [kiln],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(true))
}

fn program(csv: &[u8]) -> String {
    String::from_utf8_lossy(&csv[..csv.len().min(8192)])
        .trim_start_matches('\u{feff}')
        .lines()
        .find_map(|line| line.strip_prefix("3;program number;")?.split(';').nth(1))
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

pub fn assign(db: &Connection, kiln: i64, id: i64, csv: &[u8], info: String) -> Result<String> {
    let name = program(csv);
    db.execute("INSERT INTO program_names VALUES(?1,?2)", params![id, name])?;
    if name.is_empty() || !enabled(db, kiln)? {
        return Ok(info);
    }
    // Old databases and merged profiles may not have cached names yet.
    let mut missing=db.prepare("SELECT id,substr(csv,1,8192) FROM firings WHERE kiln_id=?1 AND id NOT IN (SELECT id FROM program_names)")?;
    let mut rows = missing.query([kiln])?;
    while let Some(row) = rows.next()? {
        let header: Vec<u8> = row.get(1)?;
        db.execute(
            "INSERT INTO program_names VALUES(?1,?2)",
            params![row.get::<_, i64>(0)?, program(&header)],
        )?;
    }
    let mut history=db.prepare("SELECT d.info FROM program_names p JOIN firings f ON f.id=p.id LEFT JOIN details d ON d.id=f.id
        WHERE f.kiln_id=?1 AND p.name=?2 AND p.id<>?3
        ORDER BY CASE WHEN json_valid(d.info) THEN json_extract(d.info,'$.date') END DESC,p.id DESC LIMIT 4")?;
    let mut rows = history.query(params![kiln, name, id])?;
    let mut common: Option<Vec<String>> = None;
    while let Some(row) = rows.next()? {
        let text: Option<String> = row.get(0)?;
        let Some(tags) = text
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| serde_json::from_value::<Vec<String>>(v["tags"].clone()).ok())
        else {
            return Ok(info);
        };
        if let Some(prev) = &mut common {
            prev.retain(|t| tags.contains(t))
        } else {
            common = Some(tags)
        }
    }
    let Some(mut tags) = common else {
        return Ok(info);
    };
    let configured = db
        .prepare("SELECT 1 FROM preferences WHERE id=?1 AND configured=1")?
        .exists([kiln])?;
    let types = db
        .prepare("SELECT tag FROM tag_colors WHERE kiln_id=?1 AND is_type=1")?
        .query_map([kiln], |r| r.get(0))?
        .collect::<Result<Vec<String>>>()?;
    tags.retain(|tag| {
        types.contains(tag)
            || (!configured
                && matches!(
                    tag.to_lowercase().as_str(),
                    "bisque" | "glaze" | "glazūra" | "luster"
                ))
    });
    if tags.is_empty() {
        return Ok(info);
    }
    let mut meta: Value = serde_json::from_str(&info).map_err(|_| rusqlite::Error::InvalidQuery)?;
    meta["tags"] = Value::from(tags);
    Ok(meta.to_string())
}

#[test]
fn latest_four_by_start_date() {
    let db = Connection::open_in_memory().unwrap();
    crate::database_tests::with_profile(&db);
    db.execute_batch("INSERT INTO kilns(name) VALUES('Other');
        INSERT INTO preferences(id) VALUES(1);
        INSERT INTO tag_colors(kiln_id,tag,color,is_type) VALUES(1,'glaze','red',1),(1,'experiment','green',0),(1,'custom','blue',1);").unwrap();
    let add = |kiln: i64, day: i64, name: &str, tags: Vec<&str>, import: bool| {
        let csv = format!("3;program number;1;{name};{day}");
        let (id, _) = crate::save(&db, kiln, "file", csv.as_bytes()).unwrap();
        let info=serde_json::json!({"date":format!("2026-01-{day:02} 12:00"),"name":"Renamed","tags":tags}).to_string();
        let info = if import {
            assign(&db, kiln, id, csv.as_bytes(), info).unwrap()
        } else {
            info
        };
        db.execute("INSERT INTO details VALUES(?1,?2)", params![id, info])
            .unwrap();
        serde_json::from_str::<Value>(&info).unwrap()["tags"].clone()
    };
    add(
        1,
        2,
        "Cone6 musu",
        vec!["glaze", "experiment", "custom"],
        false,
    );
    assert_eq!(
        add(1, 3, "  CONE6   musu ", vec![], true),
        serde_json::json!(["glaze", "custom"])
    );
    for d in 4..=5 {
        add(1, d, "Cone6 musu", vec!["glaze"], false);
    }
    add(1, 1, "Cone6 musu", vec![], false);
    add(1, 6, "Other", vec![], false);
    add(2, 7, "Cone6 musu", vec![], false);
    assert_eq!(
        add(1, 8, "Cone6 musu", vec![], true),
        serde_json::json!(["glaze"])
    );
    db.execute("UPDATE preferences SET auto_tags=0", [])
        .unwrap();
    assert_eq!(add(1, 9, "Cone6 musu", vec![], true), serde_json::json!([]));
    db.execute("UPDATE preferences SET auto_tags=1", [])
        .unwrap();
    assert_eq!(
        add(1, 10, "Cone6 musu", vec![], true),
        serde_json::json!([])
    );
}
