use serde_json::{Map, Value};
#[cfg(unix)]
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::{
    fs::{self, OpenOptions},
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};
use tauri::Manager;

const MAX_TREND_BYTES: usize = 1024 * 1024;

static LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn guard() -> Result<std::sync::MutexGuard<'static, ()>, String> {
    LOCK.get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|_| "storage".to_string())
}

fn check_regular_or_missing(path: &Path) -> Result<bool, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() || !meta.is_file() => Err("storage".into()),
        Ok(_) => Ok(true),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(_) => Err("storage".into()),
    }
}

fn temp_path(path: &Path) -> Result<PathBuf, String> {
    let mut name = path.file_name().ok_or("storage")?.to_os_string();
    name.push(".tmp");
    Ok(path.with_file_name(name))
}

pub(crate) fn load_from(path: &Path) -> Result<Value, String> {
    if !check_regular_or_missing(path)? {
        return Ok(Value::Object(Map::new()));
    }
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    let file = opts.open(path).map_err(|_| "storage")?;
    if !file.metadata().map_err(|_| "storage")?.is_file() {
        return Err("storage".into());
    }
    let mut buf = Vec::new();
    file.take((MAX_TREND_BYTES + 1) as u64)
        .read_to_end(&mut buf)
        .map_err(|_| "storage")?;
    if buf.len() > MAX_TREND_BYTES {
        return Err("size".into());
    }
    let value: Value = serde_json::from_slice(&buf).map_err(|_| "format")?;
    if !value.is_object() {
        return Err("format".into());
    }
    Ok(value)
}

pub(crate) fn save_to(path: &Path, data: &Value) -> Result<(), String> {
    if !data.is_object() {
        return Err("format".into());
    }
    let bytes = serde_json::to_vec(data).map_err(|_| "format")?;
    if bytes.len() > MAX_TREND_BYTES {
        return Err("size".into());
    }
    check_regular_or_missing(path)?;
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|_| "storage")?;
        }
    }
    let tmp = temp_path(path)?;
    if check_regular_or_missing(&tmp)? {
        fs::remove_file(&tmp).map_err(|_| "storage")?;
    }
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    let mut file = opts.open(&tmp).map_err(|_| "storage")?;
    let write_res = (|| -> Result<(), String> {
        #[cfg(unix)]
        file.set_permissions(fs::Permissions::from_mode(0o600))
            .map_err(|_| "storage")?;
        file.write_all(&bytes).map_err(|_| "storage")?;
        file.sync_all().map_err(|_| "storage")?;
        Ok(())
    })();
    drop(file);
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }
    if fs::rename(&tmp, path).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err("storage".into());
    }
    Ok(())
}

pub(crate) fn clear_at(path: &Path) -> Result<(), String> {
    if check_regular_or_missing(path)? {
        fs::remove_file(path).map_err(|_| "storage")?;
    }
    if let Ok(tmp) = temp_path(path) {
        if check_regular_or_missing(&tmp).unwrap_or(false) {
            let _ = fs::remove_file(&tmp);
        }
    }
    Ok(())
}

fn trend_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|_| "storage".to_string())?
        .join("trends-v1.json"))
}

#[tauri::command]
pub async fn trends_load(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _g = guard()?;
        load_from(&trend_path(&app)?)
    })
    .await
    .map_err(|_| "storage".to_string())?
}

#[tauri::command]
pub async fn trends_save(app: tauri::AppHandle, data: Value) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _g = guard()?;
        save_to(&trend_path(&app)?, &data)
    })
    .await
    .map_err(|_| "storage".to_string())?
}

#[tauri::command]
pub async fn trends_clear(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _g = guard()?;
        clear_at(&trend_path(&app)?)
    })
    .await
    .map_err(|_| "storage".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use uuid::Uuid;

    struct TempDir(PathBuf);
    impl TempDir {
        fn new() -> Self {
            let p = std::env::temp_dir().join(format!("quotapip-trends-{}", Uuid::new_v4()));
            fs::create_dir(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn round_trip_atomic_overwrite_and_clear() {
        let dir = TempDir::new();
        let path = dir.0.join("nested").join("trends-v1.json");
        assert_eq!(load_from(&path).unwrap(), json!({}));

        let first = json!({"v": 1, "series": [1, 2, 3]});
        save_to(&path, &first).unwrap();
        assert_eq!(load_from(&path).unwrap(), first);
        assert!(!temp_path(&path).unwrap().exists());
        #[cfg(unix)]
        assert_eq!(
            fs::symlink_metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );

        let second = json!({"v": 2, "series": [4, 5]});
        save_to(&path, &second).unwrap();
        assert_eq!(load_from(&path).unwrap(), second);
        assert!(!temp_path(&path).unwrap().exists());

        clear_at(&path).unwrap();
        assert!(!path.exists());
        assert_eq!(load_from(&path).unwrap(), json!({}));
    }

    #[test]
    fn rejects_non_objects_and_oversized_payloads() {
        let dir = TempDir::new();
        let path = dir.0.join("trends-v1.json");
        assert_eq!(save_to(&path, &json!([1, 2, 3])).unwrap_err(), "format");
        let huge = json!({"blob": "x".repeat(MAX_TREND_BYTES)});
        assert_eq!(save_to(&path, &huge).unwrap_err(), "size");
        assert!(!path.exists());

        fs::write(&path, vec![b' '; MAX_TREND_BYTES + 1]).unwrap();
        assert_eq!(load_from(&path).unwrap_err(), "size");
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_for_target_and_temp_file() {
        let dir = TempDir::new();
        let target = dir.0.join("outside.json");
        fs::write(&target, br#"{"keep":true}"#).unwrap();

        let link = dir.0.join("trends-v1.json");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert_eq!(load_from(&link).unwrap_err(), "storage");
        assert_eq!(
            save_to(&link, &json!({"evil": true})).unwrap_err(),
            "storage"
        );
        assert_eq!(clear_at(&link).unwrap_err(), "storage");
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"keep":true}"#);

        let real = dir.0.join("real-trends.json");
        let tmp_link = temp_path(&real).unwrap();
        std::os::unix::fs::symlink(&target, &tmp_link).unwrap();
        assert_eq!(save_to(&real, &json!({"x": 1})).unwrap_err(), "storage");
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"keep":true}"#);
    }
}
