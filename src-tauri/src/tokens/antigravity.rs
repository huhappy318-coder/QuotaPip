//! Antigravity writes per-step usage in its local SQLite metadata.
//! Only completed planner steps are counted. No message or generation blobs.
use super::{fingerprint, Counts, Event, Kind, Ledger};
use rusqlite::{Connection, OpenFlags};
use std::{path::Path, time::Duration};

fn varint(buf: &mut &[u8]) -> Option<u64> {
    let mut n = 0;
    for shift in (0..64).step_by(7) {
        let (&b, rest) = buf.split_first()?;
        *buf = rest;
        if shift == 63 && b > 1 {
            return None;
        }
        n |= u64::from(b & 127) << shift;
        if b < 128 {
            return Some(n);
        }
    }
    None
}

// Skip unknown fields without allocating or following untrusted lengths.
fn walk<'a>(
    mut b: &'a [u8],
    mut number: impl FnMut(u64, u64),
    mut bytes: impl FnMut(u64, &'a [u8]),
) -> Option<()> {
    while !b.is_empty() {
        let tag = varint(&mut b)?;
        let field = tag >> 3;
        if field == 0 {
            return None;
        }
        match tag & 7 {
            0 => number(field, varint(&mut b)?),
            1 => b = b.get(8..)?,
            2 => {
                let len = usize::try_from(varint(&mut b)?).ok()?;
                let (chunk, rest) = b.split_at_checked(len)?;
                bytes(field, chunk);
                b = rest;
            }
            5 => b = b.get(4..)?,
            _ => return None,
        }
    }
    Some(())
}

fn step(raw: &[u8]) -> Option<Option<Event>> {
    let (mut completed, mut usage) = (None, None);
    walk(
        raw,
        |_, _| {},
        |k, b| match k {
            8 => completed = Some(b),
            9 => usage = Some(b),
            _ => (),
        },
    )?;
    let Some(usage) = usage else {
        return Some(None);
    };
    let mut time = None;
    walk(
        completed?,
        |k, v| {
            if k == 1 {
                time = Some(v)
            }
        },
        |_, _| {},
    )?;
    let at = i64::try_from(time?).ok().filter(|v| *v > 0)?;
    let mut n = [0_u64; 11];
    let mut id = None;
    walk(
        usage,
        |k, v| {
            if k <= 10 {
                n[k as usize] = v
            }
        },
        |k, b| {
            if k == 11 && !b.is_empty() {
                id = Some(fingerprint(b))
            }
        },
    )?;
    // Field 2 excludes cached reads. Fields 9 and 10 are a split of field 3.
    let detail = n[9].checked_add(n[10])?;
    if detail > 0 && n[3] > 0 && n[3] != detail {
        return None;
    }
    let input = n[2].checked_add(n[4])?.checked_add(n[5])?;
    let counts = Counts::new(input, n[3].max(detail), n[5])?;
    if counts.total() == 0 {
        return Some(None);
    }
    Some(Some(Event {
        at,
        kind: Kind::Agy,
        model: super::ModelSeries::Unknown,
        cache_write: None,
        cache_read_known: true,
        key: id?,
        counts,
        project: None,
    }))
}

pub(super) fn scan(path: &Path, l: &mut Ledger) -> Result<(), ()> {
    // Closed WAL databases have no shared-memory file. Read those as immutable
    // snapshots, never creating SQLite sidecars in another app's directory.
    let wal = path.with_extension("db-wal");
    let closed = !wal.try_exists().map_err(|_| ())?;
    let before = path.symlink_metadata().map_err(|_| ())?;
    let mut uri = reqwest::Url::from_file_path(path).map_err(|_| ())?;
    uri.set_query(Some(if closed {
        "mode=ro&immutable=1"
    } else {
        "mode=ro"
    }));
    let conn = Connection::open_with_flags(
        uri.as_str(),
        OpenFlags::SQLITE_OPEN_READ_ONLY
            | OpenFlags::SQLITE_OPEN_URI
            | OpenFlags::SQLITE_OPEN_NO_MUTEX
            | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
    .map_err(|_| ())?;
    conn.busy_timeout(Duration::from_millis(80))
        .map_err(|_| ())?;
    conn.execute_batch(
        "PRAGMA query_only = ON; PRAGMA trusted_schema = OFF; PRAGMA temp_store = MEMORY;",
    )
    .map_err(|_| ())?;
    let mut stmt = conn
        .prepare(
            "SELECT CASE WHEN length(metadata) <= 1048576 THEN metadata END
      FROM steps WHERE step_type = 15 AND status = 3 AND metadata IS NOT NULL",
        )
        .map_err(|_| ())?;
    let mut rows = stmt.query([]).map_err(|_| ())?;
    while let Some(row) = rows.next().map_err(|_| ())? {
        match row
            .get_ref(0)
            .ok()
            .and_then(|v| v.as_blob().ok())
            .and_then(step)
        {
            Some(Some(event)) => l.push(event),
            Some(None) => (),
            None => l.partial = true,
        }
    }
    if closed
        && (wal.try_exists().map_err(|_| ())?
            || super::Stamp::from(&before)
                != super::Stamp::from(&path.symlink_metadata().map_err(|_| ())?))
    {
        return Err(());
    }
    Ok(())
}

#[test]
fn cached_input_is_counted_once_and_thinking_is_a_subset() {
    let b = [
        66, 2, 8, 99, 74, 15, 16, 11, 24, 8, 32, 2, 40, 4, 72, 5, 80, 3, 90, 1, 42,
    ];
    let event = step(&b).unwrap().unwrap();
    assert_eq!(event.at, 99);
    assert_eq!(
        event.counts,
        Counts {
            input: 17,
            output: 8,
            cached: 4,
            other: 0
        }
    );
    for i in 0..b.len() {
        assert!(step(&b[..i]).flatten().is_none())
    }
    assert!(step(&[255; 30]).is_none());
}
