use rusqlite::{Connection, OptionalExtension, Result, params};
use std::collections::{HashMap, HashSet};

#[derive(serde::Serialize)]
pub struct Inventory {
    id: i64,
    name: String,
    serial: Option<String>,
    hashes: Vec<String>,
}

pub fn inventory(db: &Connection) -> Result<Vec<Inventory>> {
    let mut hashes = db.prepare("SELECT hex(digest) FROM csv_hashes WHERE kiln_id=?1")?;
    let mut stmt = db.prepare("SELECT id,name,serial FROM kilns ORDER BY id")?;
    stmt.query_map([], |row| {
        let id = row.get(0)?;
        Ok(Inventory {
            id,
            name: row.get(1)?,
            serial: row.get(2)?,
            hashes: hashes
                .query_map([id], |r| r.get(0))?
                .collect::<Result<_>>()?,
        })
    })?
    .collect()
}

#[derive(serde::Serialize, Debug, Default, PartialEq)]
pub struct Summary {
    pub added: usize,
    pub skipped: usize,
    pub created: usize,
}

fn new_profile(tx: &Connection, src: &Connection, k: &Inventory) -> Result<i64> {
    let mut name = k.name.clone();
    let mut suffix = 1;
    while tx
        .prepare("SELECT 1 FROM kilns WHERE name=?1")?
        .exists([&name])?
    {
        suffix += 1;
        name = format!("{} ({suffix})", k.name);
    }
    tx.execute(
        "INSERT INTO kilns(name,serial) VALUES(?1,?2)",
        params![name, k.serial],
    )?;
    let id = tx.last_insert_rowid();
    if let Some((rate, kw, configured, mixed_types)) = src
        .query_row(
            "SELECT cents,rated_kw,configured,mixed_types FROM preferences WHERE id=?1",
            [k.id],
            |r| {
                Ok((
                    r.get::<_, Option<f64>>(0)?,
                    r.get::<_, f64>(1)?,
                    r.get::<_, bool>(2)?,
                    r.get::<_, bool>(3)?,
                ))
            },
        )
        .optional()?
    {
        tx.execute(
            "INSERT INTO preferences(id,cents,rated_kw,configured,auto_tags,mixed_types) VALUES(?1,?2,?3,?4,?5,?6)",
            params![id, rate, kw, configured,crate::auto_tags::enabled(src,k.id)?,mixed_types],
        )?;
    }
    if let Some((a, b)) = src
        .query_row(
            "SELECT a,b FROM comparison_colors WHERE id=?1",
            [k.id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?
    {
        tx.execute(
            "INSERT INTO comparison_colors(id,a,b) VALUES(?1,?2,?3)",
            params![id, a, b],
        )?;
    }
    Ok(id)
}

// A null destination explicitly requests a new profile. IDs only have meaning in their own database.
pub fn merge(
    live: &mut Connection,
    src: &Connection,
    mut targets: HashMap<i64, Option<i64>>,
) -> Result<Summary> {
    let tx = live.transaction()?;
    let mut stats = Summary::default();
    let mut files=src.prepare("SELECT f.id,h.digest FROM firings f JOIN csv_hashes h ON h.firing_id=f.id WHERE f.kiln_id=?1 ORDER BY f.opened,f.id")?;
    let mut data=src.prepare("SELECT f.filename,f.csv,d.info FROM firings f LEFT JOIN details d ON d.id=f.id WHERE f.id=?1")?;
    let mut colors = src.prepare("SELECT tag,color,is_type FROM tag_colors WHERE kiln_id=?1")?;
    for k in inventory(src)? {
        let target = targets.remove(&k.id).ok_or(rusqlite::Error::InvalidQuery)?;
        let matched: Option<i64> = tx
            .query_row("SELECT id FROM kilns WHERE serial=?1", [&k.serial], |r| {
                r.get(0)
            })
            .optional()?;
        if matched.is_some() && matched != target {
            return Err(rusqlite::Error::InvalidQuery);
        }
        let dest = if let Some(id) = target {
            let serial: Option<String> =
                tx.query_row("SELECT serial FROM kilns WHERE id=?1", [id], |r| r.get(0))?;
            if matched.is_none() && k.serial.is_some() && serial.is_some() {
                return Err(rusqlite::Error::InvalidQuery);
            }
            id
        } else {
            stats.created += 1;
            new_profile(&tx, src, &k)?
        };
        let mut imported_tags = HashSet::new();
        let mut rows = files.query([k.id])?;
        while let Some(row) = rows.next()? {
            let digest: Vec<u8> = row.get(1)?;
            if tx
                .prepare_cached("SELECT 1 FROM csv_hashes WHERE kiln_id=?1 AND digest=?2")?
                .exists(params![dest, digest])?
            {
                stats.skipped += 1;
                continue;
            }
            let old: i64 = row.get(0)?;
            let (filename, csv, info) = data.query_row([old], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Vec<u8>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            })?;
            tx.execute("INSERT INTO firings(kiln_id,filename,csv,opened) VALUES(?1,?2,?3,(SELECT coalesce(max(opened),0)+1 FROM firings))",params![dest,filename,csv])?;
            let id = tx.last_insert_rowid();
            crate::index_csv(&tx, id, &digest)?;
            if let Some(info) = info {
                let mut meta: serde_json::Value =
                    serde_json::from_str(&info).map_err(|_| rusqlite::Error::InvalidQuery)?;
                if let Some(obj) = meta.as_object_mut() {
                    obj.remove("id");
                }
                if let Some(tags) = meta["tags"].as_array() {
                    imported_tags.extend(tags.iter().filter_map(|t| t.as_str().map(str::to_owned)));
                }
                tx.execute(
                    "INSERT INTO details(id,info) VALUES(?1,?2)",
                    params![id, meta.to_string()],
                )?;
            }
            stats.added += 1;
        }
        let uses_defaults = target.is_some()
            && !tx
                .prepare("SELECT 1 FROM preferences WHERE id=?1 AND configured=1")?
                .exists([dest])?;
        let mut tags = colors.query([k.id])?;
        while let Some(row) = tags.next()? {
            let tag: String = row.get(0)?;
            if uses_defaults && matches!(tag.as_str(), "bisque" | "glaze" | "luster" | "experiment")
            {
                continue;
            }
            if target.is_none() || imported_tags.contains(&tag) {
                tx.execute("INSERT INTO tag_colors(kiln_id,tag,color,is_type) VALUES(?1,?2,?3,?4) ON CONFLICT(kiln_id,tag) DO NOTHING",params![dest,tag,row.get::<_,String>(1)?,row.get::<_,bool>(2)?])?;
            }
        }
    }
    if !targets.is_empty() {
        return Err(rusqlite::Error::InvalidQuery);
    }
    let mut metadata =
        src.prepare("SELECT filename,serial,stamp FROM hidden_info WHERE digest=?1")?;
    let mut hidden = src.prepare("SELECT digest,deleted FROM hidden_csv")?;
    for row in hidden.query_map([], |r| Ok((r.get::<_, Vec<u8>>(0)?, r.get::<_, bool>(1)?)))? {
        let (digest, deleted) = row?;
        let added=tx.execute("INSERT OR IGNORE INTO hidden_csv SELECT ?1,?2 WHERE NOT EXISTS(SELECT 1 FROM csv_hashes WHERE digest=?1)",rusqlite::params![digest,deleted])?;
        if added == 1 {
            let mut rows = metadata.query([&digest])?;
            if let Some(row) = rows.next()? {
                tx.execute(
                    "INSERT INTO hidden_info VALUES(?1,?2,?3,?4)",
                    rusqlite::params![
                        digest,
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, String>(2)?
                    ],
                )?;
            }
        }
    }
    tx.execute(
        "DELETE FROM hidden_csv WHERE digest IN (SELECT digest FROM csv_hashes)",
        [],
    )?;
    tx.commit()?;
    Ok(stats)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{preferences, save};
    #[test]
    fn additive_merge_with_overlapping_ids_and_serials() {
        let mut live = Connection::open_in_memory().unwrap();
        let src = Connection::open_in_memory().unwrap();
        for db in [&live, &src] {
            crate::database_tests::with_profile(db);
        }
        live.execute_batch(
            "UPDATE kilns SET serial='AAA',name='Mano';
            INSERT INTO preferences VALUES(1,21,6,1,1,0);
            INSERT INTO tag_colors VALUES(1,'glaze','red',1);
            INSERT INTO comparison_colors VALUES(1,'local','other');",
        )
        .unwrap();
        src.execute_batch("UPDATE kilns SET serial='BBB',name='Mano';
            INSERT INTO kilns(id,name,serial) VALUES(7,'Original','AAA'),(8,'Manual',NULL);
            INSERT INTO preferences VALUES(7,40,13,1,1,0),(1,20,11,1,1,1);
            INSERT INTO tag_colors VALUES(7,'glaze','blue',0),(7,'new','green',1),(1,'other','grey',0);
            INSERT INTO comparison_colors VALUES(7,'changed','test'),(1,'blue','black');").unwrap();
        save(&live, 1, "first", b"same").unwrap();
        save(&live, 1, "other", b"local").unwrap();
        live.execute("INSERT INTO details VALUES(1,'untouched')", [])
            .unwrap();
        save(&src, 1, "other kiln", b"same").unwrap();
        save(&src, 7, "renamed", b"same").unwrap();
        save(&src, 7, "incoming", b"new").unwrap();
        save(&src, 8, "manual", b"new").unwrap();
        src.execute(
            "INSERT INTO details VALUES(3,?1)",
            [r#"{"id":3,"tags":["glaze","new"],"comment":"from backup"}"#],
        )
        .unwrap();
        assert!(
            merge(
                &mut live,
                &src,
                HashMap::from([(1, None), (7, None), (8, Some(1))])
            )
            .is_err()
        );
        assert_eq!(inventory(&live).unwrap().len(), 1);
        let result = merge(
            &mut live,
            &src,
            HashMap::from([(1, None), (7, Some(1)), (8, Some(1))]),
        )
        .unwrap();
        assert_eq!(
            result,
            Summary {
                created: 1,
                added: 2,
                skipped: 2
            }
        );
        let all = inventory(&live).unwrap();
        assert_eq!(all[0].hashes.len(), 3);
        assert_eq!(all[1].name, "Mano (2)");
        assert_eq!(all[1].hashes.len(), 1);
        let (colors, _, rate) = preferences(&live, 1).unwrap();
        assert_eq!(rate, Some(21.));
        assert_eq!(colors["glaze"], "red");
        assert_eq!(colors["new"], "green");
        assert_eq!(preferences(&live, 2).unwrap().2, Some(20.));
        assert_eq!(
            live.query_row("SELECT info FROM details WHERE id=1", [], |r| r
                .get::<_, String>(0))
                .unwrap(),
            "untouched"
        );
        assert_eq!(
            live.query_row(
                "SELECT json_extract(info,'$.comment') FROM details WHERE id=4",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "from backup"
        );
        assert_eq!(
            live.query_row("SELECT a FROM comparison_colors WHERE id=1", [], |r| r
                .get::<_, String>(
                0
            ))
            .unwrap(),
            "local"
        );
        let again = merge(
            &mut live,
            &src,
            HashMap::from([(1, Some(2)), (7, Some(1)), (8, Some(1))]),
        )
        .unwrap();
        assert_eq!(
            again,
            Summary {
                created: 0,
                added: 0,
                skipped: 4
            }
        );
    }
}
