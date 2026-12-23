//! Optional enrollment by local pipe. The WebView only receives opaque IDs.
use crate::{source::Reading, transport};
use keyring::Entry;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs::{self, OpenOptions},
    io::{IsTerminal, Read, Write},
    os::unix::fs::OpenOptionsExt,
    path::PathBuf,
};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Setup {
    deepseek: String,
    offer: Offer,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Offer {
    base: String,
    secret: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Links {
    pub deepseek: String,
    pub opus: String,
}

fn validated_base(raw: &str) -> Result<Url, String> {
    let base = Url::parse(raw).map_err(|_| "invalid")?;
    if base.scheme() != "https"
        || base.host_str().is_none()
        || !base.username().is_empty()
        || base.password().is_some()
        || base.query().is_some()
        || base.fragment().is_some()
        || !matches!(
            base.path(),
            "/dashboard/billing/" | "/v1/dashboard/billing/"
        )
    {
        return Err("invalid".into());
    }
    Ok(base)
}

fn parse_offer(plan: &Value, bill: &Value) -> Result<Vec<Reading>, String> {
    let cap = plan["hard_limit_usd"]
        .as_f64()
        .filter(|v| v.is_finite() && *v > 0.0)
        .ok_or("format")?;
    let usage = bill["total_usage"]
        .as_f64()
        .filter(|v| v.is_finite() && *v >= 0.0)
        .ok_or("format")?;
    let expires = plan["access_until"]
        .as_i64()
        .filter(|t| (1..=253402300799).contains(t))
        .ok_or("format")?;
    // Keep this inherited cents estimate explicit and stop on a change to the unit contract.
    if ["unit", "billing_unit", "currency", "total_usage_usd"]
        .iter()
        .any(|k| !bill[*k].is_null())
    {
        return Err("format".into());
    }
    let cost = usage / 100.0;
    if cap > 1e14 || cost > 1e14 {
        return Err("format".into());
    }
    Ok(vec![Reading {
        pool: "offer".into(),
        window: "expiry".into(),
        amount: Some(format!("{:.2}", (cap - cost).max(0.0))),
        currency: Some("USD".into()),
        reset: Some(expires),
        parts: vec![
            ("cap".into(), format!("USD {cap:.2}")),
            ("estimated".into(), format!("≈ USD {cost:.2}")),
        ],
        ..Default::default()
    }])
}

fn query_offer(offer: &Offer) -> Result<Vec<Reading>, String> {
    let base = validated_base(&offer.base)?;
    let get = |part: &str| {
        transport::quota_json(
            base.join(part).map_err(|_| "invalid")?.as_str(),
            &offer.secret,
        )
    };
    parse_offer(&get("subscription")?, &get("usage")?)
}

fn vault(id: &str) -> Result<Entry, String> {
    let id = Uuid::parse_str(id).map_err(|_| "invalid")?;
    Entry::new("app.quotapip.desktop.opus", &id.to_string()).map_err(|_| "vault".into())
}

pub fn read_offer(id: &str) -> Result<Vec<Reading>, String> {
    let saved = vault(id)?.get_password().map_err(|e| match e {
        keyring::Error::NoEntry => "auth",
        _ => "vault",
    })?;
    let offer = serde_json::from_str(&saved).map_err(|_| "vault")?;
    query_offer(&offer)
}

pub fn forget_offer(id: &str) -> Result<(), String> {
    match vault(id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("vault".into()),
    }
}
fn marker() -> Result<PathBuf, String> {
    Ok(std::env::home_dir()
        .ok_or("storage")?
        .join("Library/Application Support/app.quotapip.desktop/pending-links-v1.json"))
}

pub fn pending() -> Result<Option<Links>, String> {
    let path = marker()?;
    match fs::symlink_metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Ok(m) if m.is_file() && m.len() <= 384 => {
            let bytes = fs::read(path).map_err(|_| "storage")?;
            let result: Links = serde_json::from_slice(&bytes).map_err(|_| "storage")?;
            for id in [&result.deepseek, &result.opus] {
                Uuid::parse_str(id).map_err(|_| "storage")?;
            }
            Ok(Some(result))
        }
        _ => Err("storage".into()),
    }
}

pub fn finish(id: &str) -> Result<(), String> {
    if pending()?.is_some_and(|p| p.opus == id) {
        fs::remove_file(marker()?).map_err(|_| "storage".into())
    } else {
        Err("invalid".into())
    }
}

pub fn provision() -> Result<(), String> {
    if std::io::stdin().is_terminal() || pending()?.is_some() {
        return Err("pending".into());
    }
    let mut raw = Vec::new();
    std::io::stdin()
        .take(8193)
        .read_to_end(&mut raw)
        .map_err(|_| "input")?;
    if raw.len() > 8192 {
        return Err("input".into());
    }
    let input: Setup = serde_json::from_slice(&raw).map_err(|_| "input")?;
    let path = marker()?;
    fs::create_dir_all(path.parent().ok_or("storage")?).map_err(|_| "storage")?;
    query_offer(&input.offer).map_err(|s| format!("offer {s}"))?;
    let opus = Uuid::new_v4().to_string();
    let entry = vault(&opus)?;
    let encoded = serde_json::to_string(&input.offer).map_err(|_| "format")?;
    let (deep, _) =
        transport::connect("deepseek", &input.deepseek).map_err(|s| format!("wallet {s}"))?;
    let mut created = false;
    let result = (|| -> Result<(), String> {
        entry.set_password(&encoded).map_err(|_| "vault")?;
        let links = Links {
            deepseek: deep.clone(),
            opus: opus.clone(),
        };
        let bytes = serde_json::to_vec(&links).map_err(|_| "format")?;
        let mut file = OpenOptions::new()
            .write(true)
            .mode(0o600)
            .create_new(true)
            .open(&path)
            .map_err(|_| "storage")?;
        created = true;
        file.write_all(&bytes)
            .and_then(|_| file.sync_all())
            .map_err(|_| "storage")?;
        Ok(())
    })();
    if result.is_err() {
        let a = transport::forget("deepseek", &deep);
        let b = forget_offer(&opus);
        if created {
            fs::remove_file(&path).map_err(|_| "storage")?;
        }
        a?;
        b?;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn offer_marks_estimate_and_expiry_without_a_subscription_window() {
        let plan = json!({"hard_limit_usd":65.0,"access_until":1900000200});
        let rows = parse_offer(&plan, &json!({"total_usage":1234.23})).unwrap();
        assert_eq!(rows[0].amount.as_deref(), Some("52.66"));
        assert_eq!(rows[0].reset, Some(1900000200));
        assert_eq!(rows[0].remaining, None);
        assert_eq!(rows[0].window, "expiry");
        for bad in [
            json!({}),
            json!({"total_usage":-1}),
            json!({"total_usage":2,"unit":"usd"}),
        ] {
            assert!(parse_offer(&plan, &bad).is_err());
        }
    }
    #[test]
    fn offer_pins_the_scheme_and_path() {
        assert!(validated_base("https://billing.example.org/dashboard/billing/").is_ok());
        for url in [
            "file:///dashboard/billing/",
            "http://example.org/dashboard/billing/",
            "https://sample@example.org/dashboard/billing/",
            "https://example.org/foo/",
            "https://example.org/dashboard/billing/?to=bad",
        ] {
            assert!(validated_base(url).is_err());
        }
        assert!(vault("invalid").is_err());
    }
}
