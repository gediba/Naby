use crate::{auto_tags, index_csv, serial};
use rusqlite::{Connection, params};
use sha2::{Digest, Sha256};

pub(crate) fn initialize(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS firings (
        id INTEGER PRIMARY KEY,
        filename TEXT NOT NULL,
        csv BLOB NOT NULL,
        opened INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS details (id INTEGER PRIMARY KEY REFERENCES firings(id) ON DELETE CASCADE, info TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tag_colors (tag TEXT PRIMARY KEY, color TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS preferences (id INTEGER PRIMARY KEY CHECK(id=1), cents REAL CHECK(cents>=0));
    CREATE TABLE IF NOT EXISTS hidden_csv(digest BLOB PRIMARY KEY NOT NULL CHECK(length(digest)=32), deleted INTEGER NOT NULL CHECK(deleted IN (0,1)));
    CREATE TABLE IF NOT EXISTS hidden_info(
        digest BLOB PRIMARY KEY REFERENCES hidden_csv(digest) ON DELETE CASCADE,
        filename TEXT NOT NULL, serial TEXT, stamp TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS by_opened ON firings(opened);
    CREATE TABLE IF NOT EXISTS csv_hashes (
        firing_id INTEGER PRIMARY KEY REFERENCES firings(id) ON DELETE CASCADE,
        digest BLOB NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS comparison_colors (id INTEGER PRIMARY KEY CHECK(id=1), a TEXT NOT NULL, b TEXT NOT NULL);
    PRAGMA foreign_keys=ON;",
    )?;
    let tx = db.unchecked_transaction()?;
    if !tx
        .prepare("SELECT * FROM preferences")?
        .column_names()
        .contains(&"rated_kw")
    {
        tx.execute_batch(
            "ALTER TABLE preferences ADD COLUMN rated_kw REAL NOT NULL DEFAULT 9 CHECK(rated_kw>0)",
        )?;
    }
    if !tx
        .prepare("SELECT * FROM tag_colors")?
        .column_names()
        .contains(&"is_type")
    {
        tx.execute_batch("ALTER TABLE tag_colors ADD COLUMN is_type INTEGER NOT NULL DEFAULT 0;
            UPDATE tag_colors SET is_type=1 WHERE lower(tag) IN ('bisque','glaze','glazūra','luster');")?;
    }
    if !tx
        .prepare("SELECT * FROM firings")?
        .column_names()
        .contains(&"kiln_id")
    {
        tx.execute_batch("
        CREATE TABLE kilns(id INTEGER PRIMARY KEY,name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(name))>0),serial TEXT COLLATE NOCASE UNIQUE);
        INSERT INTO kilns(id,name) SELECT 1,'Krosnis 1'
        WHERE EXISTS(SELECT 1 FROM firings) OR EXISTS(SELECT 1 FROM preferences)
        OR EXISTS(SELECT 1 FROM tag_colors) OR EXISTS(SELECT 1 FROM comparison_colors);
        ALTER TABLE firings ADD COLUMN kiln_id INTEGER NOT NULL DEFAULT 1;
        CREATE INDEX kiln_history ON firings(kiln_id,opened);
        ALTER TABLE preferences RENAME TO old_prefs;
        CREATE TABLE preferences(id INTEGER PRIMARY KEY REFERENCES kilns(id),cents REAL CHECK(cents>=0),rated_kw REAL NOT NULL DEFAULT 9 CHECK(rated_kw>0));
        INSERT INTO preferences SELECT id,cents,rated_kw FROM old_prefs;
        DROP TABLE old_prefs;
        ALTER TABLE preferences ADD COLUMN configured INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE comparison_colors RENAME TO old_palette;
        CREATE TABLE comparison_colors(id INTEGER PRIMARY KEY REFERENCES kilns(id),a TEXT NOT NULL,b TEXT NOT NULL);
        INSERT INTO comparison_colors SELECT id,a,b FROM old_palette;
        DROP TABLE old_palette;
        ALTER TABLE tag_colors RENAME TO old_tags;
        CREATE TABLE tag_colors(kiln_id INTEGER REFERENCES kilns(id),tag TEXT,color TEXT NOT NULL,is_type INTEGER NOT NULL,PRIMARY KEY(kiln_id,tag));
        INSERT INTO tag_colors SELECT 1,tag,color,is_type FROM old_tags;
        DROP TABLE old_tags;
        ALTER TABLE csv_hashes RENAME TO old_hashes;
        CREATE TABLE csv_hashes(firing_id INTEGER PRIMARY KEY REFERENCES firings(id) ON DELETE CASCADE,kiln_id INTEGER NOT NULL REFERENCES kilns(id),digest BLOB NOT NULL, UNIQUE(kiln_id,digest));
        INSERT INTO csv_hashes SELECT firing_id,1,digest FROM old_hashes;
        DROP TABLE old_hashes;")?;
        let mut serials = std::collections::BTreeSet::new();
        let mut stmt = tx.prepare("SELECT substr(csv,1,8192) FROM firings")?;
        for bytes in stmt.query_map([], |r| r.get::<_, Vec<u8>>(0))? {
            if let Some(sn) = serial(&bytes?) {
                serials.insert(sn);
            }
            if serials.len() > 1 {
                break;
            }
        }
        if serials.len() == 1 {
            tx.execute(
                "UPDATE kilns SET serial=?1 WHERE id=1",
                [serials.first().unwrap()],
            )?;
        }
    }
    {
        if tx
            .prepare("SELECT * FROM kilns")?
            .column_names()
            .contains(&"model")
        {
            let names = tx
                .prepare("SELECT id,name,trim(model) FROM kilns WHERE trim(model)!='' ORDER BY id")?
                .query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            for (id, name, model) in names {
                if name.to_lowercase().contains(&model.to_lowercase()) {
                    continue;
                }
                let base = format!("{name} {model}");
                let mut label = base.clone();
                let mut suffix = 1;
                while tx.execute(
                    "UPDATE OR IGNORE kilns SET name=?1 WHERE id=?2",
                    params![label, id],
                )? == 0
                {
                    suffix += 1;
                    label = format!("{base} ({suffix})");
                }
            }
            tx.execute_batch("ALTER TABLE kilns DROP COLUMN model")?;
        }
        let mut missing = tx
            .prepare("SELECT id FROM firings WHERE id NOT IN (SELECT firing_id FROM csv_hashes)")?;
        let ids = missing
            .query_map([], |r| r.get::<_, i64>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for id in ids {
            let bytes: Vec<u8> =
                tx.query_row("SELECT csv FROM firings WHERE id=?1", [id], |r| r.get(0))?;
            index_csv(&tx, id, &Sha256::digest(bytes))?;
        }
    }
    auto_tags::initialize(&tx)?;
    if !tx
        .prepare("SELECT * FROM preferences")?
        .column_names()
        .contains(&"mixed_types")
    {
        tx.execute_batch("ALTER TABLE preferences ADD COLUMN mixed_types INTEGER NOT NULL DEFAULT 0 CHECK(mixed_types IN (0,1))")?;
    }
    tx.commit()
}
