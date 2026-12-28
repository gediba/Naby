use super::*;

#[test]
fn delete_only_confirmed_profile() {
    let mut db = Connection::open_in_memory().unwrap();
    with_profile(&db);
    db.execute_batch(
        "INSERT INTO kilns(name) VALUES('Antra');
        INSERT INTO preferences(id,cents) VALUES(1,12),(2,25);
        INSERT INTO comparison_colors VALUES(1,'a','b'),(2,'c','d');
        INSERT INTO tag_colors VALUES(1,'x','a',1),(2,'x','b',0);",
    )
    .unwrap();
    for k in 1..=2 {
        let (id, _) = save(&db, k, "a", b"data").unwrap();
        db.execute("INSERT INTO details VALUES(?1,'test')", [id])
            .unwrap();
    }
    assert!(remove_profile(&mut db, 1, "wrong", 1).is_err());
    assert!(remove_profile(&mut db, 1, "Krosnis 1", 0).is_err());
    assert_eq!(remove_profile(&mut db, 1, "Krosnis 1", 1).unwrap(), 2);
    for table in [
        "firings",
        "details",
        "csv_hashes",
        "preferences",
        "tag_colors",
        "comparison_colors",
        "kilns",
    ] {
        assert_eq!(
            db.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
    assert_eq!(preferences(&db, 2).unwrap().2, Some(25.));
    assert_eq!(remove_profile(&mut db, 2, "Antra", 1).unwrap(), 0);
    initialize(&db).unwrap();
    assert!(merge::inventory(&db).unwrap().is_empty());
    assert!(latest(&db).unwrap().is_none());
}

#[test]
fn assign_only_available_serial() {
    let db = Connection::open_in_memory().unwrap();
    with_profile(&db);
    db.execute("INSERT INTO kilns(id,name) VALUES(2,'Second')", [])
        .unwrap();
    let bind = |id, sn: &str| {
        assign_serial(
            &db,
            id,
            format!("86;Furnace-SN;{sn}").as_bytes(),
            Some(sn.to_owned()),
        )
        .unwrap()
    };
    assert_eq!(bind(2, "123").as_deref(), Some("123"));
    assert_eq!(bind(2, "456"), None);
    assert_eq!(bind(1, "123"), None);
    assert_eq!(bind(1, "-"), None);
    assert_eq!(bind(1, "456").as_deref(), Some("456"));
}

#[test]
fn different_serials_in_selected_profile() {
    let db = Connection::open_in_memory().unwrap();
    with_profile(&db);
    for sn in ["111", "222"] {
        assert!(
            save(&db, 1, "test.csv", format!("86;Furnace-SN;{sn}").as_bytes())
                .unwrap()
                .1
        );
    }
    let rows = import_rows(&db).unwrap();
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|row| row.kiln == Some(1)));
}

#[test]
fn hidden_csv_lifecycle() {
    let mut db = Connection::open_in_memory().unwrap();
    with_profile(&db);
    let key = inbox::hex(&Sha256::digest(b"abc"));
    let state = |db: &Connection| {
        db.query_row("SELECT deleted FROM hidden_csv", [], |r| {
            r.get::<_, bool>(0)
        })
        .optional()
        .unwrap()
    };
    let file = || HiddenInfo {
        key: key.clone(),
        name: "ignored.csv".into(),
        serial: Some("111".into()),
        date: "2026-10-10".into(),
    };
    remember_ignored(&mut db, vec![file()]).unwrap();
    let rows = import_rows(&db).unwrap();
    assert_eq!(rows[0].name, "ignored.csv");
    assert_eq!(rows[0].serial.as_deref(), Some("111"));
    clear_hidden(&mut db, vec![rows[0].key.clone()]).unwrap();
    assert!(import_rows(&db).unwrap().is_empty());
    assert_eq!(
        db.query_row("SELECT count(*) FROM hidden_info", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    remember_ignored(&mut db, vec![file()]).unwrap();
    assert_eq!(state(&db), Some(false));
    let (id, _) = save(&db, 1, "renamed.csv", b"abc").unwrap();
    assert_eq!(state(&db), None);
    db.execute("INSERT INTO details VALUES(?1,'tags and comment')", [id])
        .unwrap();
    forget_firing(&mut db, 1, id).unwrap();
    let rows = import_rows(&db).unwrap();
    assert_eq!(rows[0].name, "renamed.csv");
    assert_eq!(rows[0].deleted, Some(true));
    assert!(resolve_deletion(&mut db, 2, id, true).is_err());
    resolve_deletion(&mut db, 1, id, true).unwrap();
    assert_eq!(state(&db), None);
    assert_eq!(
        db.query_row("SELECT info FROM details WHERE id=?1", [id], |r| r
            .get::<_, String>(0))
            .unwrap(),
        "tags and comment"
    );
    assert_eq!(save(&db, 1, "renamed.csv", b"abc").unwrap(), (id, false));
    forget_firing(&mut db, 1, id).unwrap();
    resolve_deletion(&mut db, 1, id, false).unwrap();
    assert!(resolve_deletion(&mut db, 1, id, true).is_err());
    remember_ignored(&mut db, vec![file()]).unwrap();
    assert_eq!(state(&db), Some(true));
    assert!(save(&db, 1, "again.csv", b"abc").unwrap().1);
    assert_eq!(state(&db), None);
}

#[test]
fn profile_migration_and_isolation() {
    let mut db = Connection::open_in_memory().unwrap();
    db.execute_batch(
        "CREATE TABLE firings(id INTEGER PRIMARY KEY,filename TEXT,csv BLOB,opened INTEGER);
        INSERT INTO firings VALUES(1,'old.csv',cast('86;Furnace-SN;900001' as blob),1);
        CREATE TABLE preferences(id INTEGER PRIMARY KEY,cents REAL,rated_kw REAL);
        INSERT INTO preferences VALUES(1,21,6);
        CREATE TABLE tag_colors(tag TEXT PRIMARY KEY,color TEXT,is_type INTEGER);
        INSERT INTO tag_colors VALUES('glaze','blue',1);
        CREATE TABLE comparison_colors(id INTEGER PRIMARY KEY,a TEXT,b TEXT);
        INSERT INTO comparison_colors VALUES(1,'red','green');",
    )
    .unwrap();
    initialize(&db).unwrap();
    assert_eq!(
        db.query_row("SELECT serial FROM kilns", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "900001"
    );
    db.execute_batch(
        "INSERT INTO kilns(name) VALUES('Antra');INSERT INTO details VALUES(1,'original');",
    )
    .unwrap();
    db.execute_batch("ALTER TABLE kilns ADD COLUMN model TEXT NOT NULL DEFAULT ''; UPDATE kilns SET model='AC590' WHERE id=1;").unwrap();
    initialize(&db).unwrap();
    assert_eq!(
        db.query_row("SELECT name FROM kilns WHERE id=1", [], |r| r
            .get::<_, String>(0))
            .unwrap(),
        "Krosnis 1 AC590"
    );
    let data = b"without SN";
    let (a, _) = save(&db, 1, "a", data).unwrap();
    let (b, _) = save(&db, 2, "b", data).unwrap();
    assert_ne!(a, b);
    assert_eq!(save(&db, 2, "b", data).unwrap(), (b, false));
    assert_eq!(preferences(&db, 2).unwrap(), (Colors::new(), false, None));
    let colors = Colors::from([("glaze".into(), "orange".into())]);
    apply_settings(
        &mut db,
        2,
        colors.clone(),
        Some(32.),
        vec![],
        vec![],
        ["black".into(), "white".into()],
        12.,
        true,
        false,
    )
    .unwrap();
    assert!(
        apply_settings(
            &mut db,
            2,
            Colors::new(),
            None,
            vec![(1, "wrong".into())],
            vec![],
            Default::default(),
            9.,
            true,
            false,
        )
        .is_err()
    );
    initialize(&db).unwrap();
    assert_eq!(preferences(&db, 2).unwrap(), (colors, true, Some(32.)));
    assert_eq!(
        preferences(&db, 1).unwrap(),
        (
            Colors::from([("glaze".into(), "blue".into())]),
            true,
            Some(21.)
        )
    );
    assert_eq!(db.query_row("SELECT count(*) FROM preferences p JOIN comparison_colors c ON c.id=p.id WHERE p.id=1 AND rated_kw=6 AND c.a='red' AND c.b='green'",[],|r|r.get::<_,i64>(0)).unwrap(),1);
}

#[test]
fn settings_persist_and_rollback() {
    let mut db = Connection::open_in_memory().unwrap();
    with_profile(&db);
    assert!(!preferences(&db, 1).unwrap().1);
    let (id, _) = save(&db, 1, "sample", b"data").unwrap();
    db.execute("INSERT INTO details VALUES (?1,'old')", [id])
        .unwrap();
    let colors = Colors::from([("new".into(), "#884422".into())]);
    apply_settings(
        &mut db,
        1,
        colors.clone(),
        Some(25.5),
        vec![(id, "new".into())],
        vec!["new".into()],
        ["#123456".into(), "#abcdef".into()],
        12.5,
        true,
        false,
    )
    .unwrap();
    initialize(&db).unwrap();
    assert!(
        apply_settings(
            &mut db,
            1,
            Colors::new(),
            None,
            vec![(id, "invalid".into()), (99, "missing".into())],
            vec![],
            Default::default(),
            9.0,
            true,
            false,
        )
        .is_err()
    );
    assert_eq!(
        db.query_row("SELECT a,b FROM comparison_colors", [], |r| Ok([
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?
        ]))
        .unwrap(),
        ["#123456", "#abcdef"]
    );
    assert_eq!(
        db.query_row("SELECT rated_kw FROM preferences", [], |r| r
            .get::<_, f64>(0))
            .unwrap(),
        12.5
    );
    assert_eq!(preferences(&db, 1).unwrap(), (colors, true, Some(25.5)));
    assert_eq!(
        db.query_row("SELECT info FROM details", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "new"
    );
    assert_eq!(
        db.query_row("SELECT is_type FROM tag_colors", [], |r| r
            .get::<_, bool>(0))
            .unwrap(),
        true
    );
    apply_settings(
        &mut db,
        1,
        Colors::new(),
        None,
        vec![],
        vec![],
        Default::default(),
        9.0,
        true,
        false,
    )
    .unwrap();
    assert_eq!(preferences(&db, 1).unwrap(), (Colors::new(), true, None));
}

#[test]
fn legacy_import_and_snapshot() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE firings(id INTEGER PRIMARY KEY,filename TEXT,csv BLOB,opened INTEGER); INSERT INTO firings VALUES(1,'old.csv',x'393b616263',1);").unwrap();
    initialize(&db).unwrap();
    assert_eq!(save(&db, 1, "renamed.csv", b"9;abc").unwrap(), (1, false));
    assert!(save(&db, 1, "old.csv", b"9;changed").unwrap().1);
    initialize(&db).unwrap();
    let path = std::env::temp_dir().join(format!("kilnlog-test-{}.db", std::process::id()));
    write_backup(&db, &path).unwrap();
    assert!(write_backup(&db, &path).is_err());
    db.execute("DELETE FROM firings", []).unwrap();
    assert_eq!(
        db.query_row("SELECT count(*) FROM csv_hashes", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
    let copy = Connection::open(&path).unwrap();
    assert_eq!(latest(&copy).unwrap().unwrap().1, b"9;changed");
    assert_eq!(
        copy.query_row("SELECT count(*) FROM csv_hashes", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        2
    );
    drop(copy);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn reimport_restores_original_without_duplicate() {
    let db = Connection::open_in_memory().unwrap();
    with_profile(&db);
    assert!(latest(&db).unwrap().is_none());
    let data = include_bytes!("../../public/sample.csv");
    save(&db, 1, "first.csv", data).unwrap();
    save(&db, 1, "second.csv", b"second").unwrap();
    save(&db, 1, "copy.csv", data).unwrap();
    assert_eq!(
        latest(&db).unwrap(),
        Some(("first.csv".into(), data.to_vec()))
    );
    assert_eq!(
        db.query_row("SELECT count(*) FROM firings", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        2
    );
}

pub(super) fn with_profile(db: &Connection) {
    initialize(db).unwrap();
    db.execute("INSERT INTO kilns(name) VALUES('Krosnis 1')", [])
        .unwrap();
}

#[test]
fn first_log_creates_only_one_profile() {
    let mut db = Connection::open_in_memory().unwrap();
    initialize(&db).unwrap();
    assert!(merge::inventory(&db).unwrap().is_empty());
    restore::validate(&db, false).unwrap();
    let tx = db.transaction().unwrap();
    import_target(&tx, 0, Some("Canceled".into())).unwrap();
    tx.rollback().unwrap();
    assert!(merge::inventory(&db).unwrap().is_empty());
    let tx = db.transaction().unwrap();
    let kiln = import_target(&tx, 0, Some("Test".into())).unwrap();
    save(&tx, kiln, "first.csv", b"9;abc").unwrap();
    assert!(import_target(&tx, 0, Some("Duplicate".into())).is_err());
    tx.commit().unwrap();
    initialize(&db).unwrap();
    assert_eq!(merge::inventory(&db).unwrap().len(), 1);
}

#[test]
fn merge_into_empty_library() {
    let mut live = Connection::open_in_memory().unwrap();
    let src = Connection::open_in_memory().unwrap();
    initialize(&live).unwrap();
    initialize(&src).unwrap();
    src.execute_batch("INSERT INTO kilns(id,name,serial) VALUES(3,'A','111'),(7,'B','222')")
        .unwrap();
    for id in [3, 7] {
        save(&src, id, "test.csv", b"9;abc").unwrap();
    }
    let result = merge::merge(&mut live, &src, [(3, None), (7, None)].into()).unwrap();
    assert_eq!((result.created, result.added), (2, 2));
    assert_eq!(merge::inventory(&live).unwrap().len(), 2);
}
