use chrono::DateTime;
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Serialize, Default)]
pub struct Reading {
    pub pool: String,
    pub window: String,
    pub remaining: Option<f64>,
    pub reset: Option<i64>,
    pub amount: Option<String>,
    pub currency: Option<String>,
    pub parts: Vec<(String, String)>,
    pub available: Option<bool>,
}

fn percent(n: f64) -> Result<f64, String> {
    if (0.0..=100.0).contains(&n) {
        Ok(n)
    } else {
        Err("format".into())
    }
}

fn number(v: &Value) -> Result<String, String> {
    let s = match v {
        Value::Number(x) => x.to_string(),
        Value::String(x) => x.clone(),
        _ => return Err("format".into()),
    };
    if s.len() > 36 || !s.parse::<f64>().is_ok_and(f64::is_finite) {
        return Err("format".into());
    }
    Ok(s)
}

fn balance(
    pool: &str,
    currency: &str,
    amount: &Value,
    parts: &[(&str, &Value)],
) -> Result<Reading, String> {
    let mut row = Reading {
        pool: pool.into(),
        window: "balance".into(),
        currency: Some(currency.into()),
        amount: Some(number(amount)?),
        ..Default::default()
    };
    for (name, v) in parts {
        if !v.is_null() {
            row.parts.push((name.to_string(), number(v)?));
        }
    }
    Ok(row)
}

fn reset_time(value: &Value) -> Result<Option<i64>, String> {
    if value.is_null() || value.as_str() == Some("") {
        return Ok(None);
    }
    let timestamp = if let Some(s) = value.as_str() {
        DateTime::parse_from_rfc3339(s)
            .map_err(|_| "format")?
            .timestamp()
    } else {
        value.as_i64().ok_or("format")?
    };
    if timestamp == 0 {
        return Ok(None);
    }
    if !(1..=253402300799).contains(&timestamp) {
        return Err("format".into());
    }
    Ok(Some(timestamp))
}

fn codex_window(pool: &str, value: &Value) -> Result<Reading, String> {
    let mins = value["windowDurationMins"].as_u64();
    let window = match mins {
        Some(300) => "5h".into(),
        Some(1440) => "daily".into(),
        Some(10080) => "weekly".into(),
        Some(n) if n > 0 => format!("{n}m"),
        _ => "unknown".into(),
    };
    Ok(Reading {
        pool: pool.into(),
        window,
        remaining: Some(100.0 - percent(value["usedPercent"].as_f64().ok_or("format")?)?),
        reset: reset_time(&value["resetsAt"])?,
        ..Default::default()
    })
}

fn parse_codex(data: &Value) -> Result<Vec<Reading>, String> {
    let mut out = vec![];
    let mut pools = vec![];
    let default = &data["rateLimits"];
    if !default.is_null() {
        pools.push((default["limitId"].as_str().unwrap_or("codex"), default));
    }
    if let Some(map) = data["rateLimitsByLimitId"].as_object() {
        for (key, info) in map {
            let id = info["limitId"].as_str().unwrap_or(key);
            if !pools.iter().any(|(old, _)| *old == id) {
                pools.push((id, info));
            }
        }
    }
    for (id, pool) in pools {
        let name = pool["limitName"].as_str().unwrap_or(id);
        for key in ["primary", "secondary"] {
            if !pool[key].is_null() {
                out.push(codex_window(name, &pool[key])?);
            }
        }
        if id == "codex" && !pool["credits"]["balance"].is_null() {
            out.push(balance(
                "credits",
                "credits",
                &pool["credits"]["balance"],
                &[],
            )?);
        }
    }
    Ok(out)
}

fn parse_agy(data: &Value) -> Result<Vec<Reading>, String> {
    let mut out = vec![];
    for group in data["command"]["data"]["groups"]
        .as_array()
        .ok_or("format")?
    {
        let pool = group["name"].as_str().ok_or("format")?;
        for b in group["buckets"].as_array().ok_or("format")? {
            let window = b["window"].as_str().ok_or("format")?;
            let pct = percent(b["remaining_fraction"].as_f64().ok_or("format")? * 100.0)?;
            out.push(Reading {
                pool: pool.into(),
                window: window.into(),
                remaining: Some(pct),
                reset: reset_time(&b["reset_time"])?,
                ..Default::default()
            });
        }
    }
    Ok(out)
}

fn parse_minimax(data: &Value) -> Result<Vec<Reading>, String> {
    match data["base_resp"]["status_code"].as_i64() {
        Some(0) => (),
        Some(1016) => return Err("auth".into()),
        Some(1003) => return Err("denied".into()),
        _ => return Err("format".into()),
    }
    let mut out = vec![];
    for r in data["model_remains"].as_array().ok_or("format")? {
        for (k, window, end) in [
            ("interval", "5h", "end_time"),
            ("weekly", "weekly", "weekly_end_time"),
        ] {
            let remaining = match r[format!("current_{k}_status")].as_i64() {
                Some(3) => continue,
                Some(2) => 0.0,
                Some(1) => {
                    let value = r[format!("current_{k}_used_percent")]
                        .as_str()
                        .and_then(|s| s.strip_suffix('%'))
                        .ok_or("format")?;
                    100.0 - percent(value.parse().map_err(|_| "format")?)?
                }
                _ => return Err("format".into()),
            };
            let reset = match r[end].as_i64() {
                Some(n) if n >= 1_000_000_000_000 => reset_time(&Value::from(n / 1000))?,
                Some(0) => None,
                None if r[end].is_null() => None,
                _ => return Err("format".into()),
            };
            out.push(Reading {
                pool: r["model_name"].as_str().unwrap_or("general").into(),
                window: window.into(),
                remaining: Some(remaining),
                reset,
                ..Default::default()
            });
        }
    }
    Ok(out)
}

pub fn parse(kind: &str, data: &Value) -> Result<Vec<Reading>, String> {
    let rows = match kind {
        "codex" => parse_codex(data)?,
        "agy" => parse_agy(data)?,
        "minimax" | "minimax-int" => parse_minimax(data)?,
        "deepseek" => {
            let mut rows = vec![];
            for v in data["balance_infos"].as_array().ok_or("format")? {
                let currency = v["currency"]
                    .as_str()
                    .filter(|s| matches!(*s, "CNY" | "USD"))
                    .ok_or("format")?;
                let mut row = balance(
                    "wallet",
                    currency,
                    &v["total_balance"],
                    &[
                        ("gift", &v["granted_balance"]),
                        ("cash", &v["topped_up_balance"]),
                    ],
                )?;
                row.available = data["is_available"].as_bool();
                rows.push(row);
            }
            rows
        }
        "kimi" | "kimi-int" => {
            if data["code"].as_i64() != Some(0) {
                return Err("format".into());
            }
            let v = &data["data"];
            vec![balance(
                "wallet",
                if kind == "kimi" { "CNY" } else { "USD" },
                &v["available_balance"],
                &[
                    ("voucher", &v["voucher_balance"]),
                    ("cash", &v["cash_balance"]),
                ],
            )?]
        }
        "siliconflow" | "siliconflow-int" => {
            if data["code"].as_i64() != Some(20000) || data["status"].as_bool() != Some(true) {
                return Err("format".into());
            }
            let d = &data["data"];
            let mut row = balance(
                "wallet",
                if kind == "siliconflow" { "CNY" } else { "USD" },
                &d["totalBalance"],
                &[("gift", &d["balance"]), ("cash", &d["chargeBalance"])],
            )?;
            row.available = d["status"].as_str().map(|s| s == "normal");
            vec![row]
        }
        "openrouter" => {
            let d = &data["data"];
            if d["limit"].is_null() {
                let mut used = balance("usage", "USD", &d["usage"], &[])?;
                used.window = "spent".into();
                vec![used]
            } else {
                vec![balance(
                    "keyBudget",
                    "USD",
                    &d["limit_remaining"],
                    &[("cap", &d["limit"]), ("spent", &d["usage"])],
                )?]
            }
        }
        _ => return Err("unsupported".into()),
    };
    if rows.is_empty()
        || rows.len() > 64
        || rows.iter().any(|r| {
            r.pool.len() > 120
                || r.window.len() > 40
                || r.pool.trim().is_empty()
                || r.window.trim().is_empty()
                || r.pool.chars().any(char::is_control)
                || r.window.chars().any(char::is_control)
        })
    {
        return Err("format".into());
    }
    Ok(rows)
}

#[cfg(test)]
mod adapter_boundary_tests {
    use super::*;
    use serde_json::json;

    // codex：secondary 为 null 时跳过，100% 已用换算为 0% 剩余
    #[test]
    fn codex_skips_null_secondary_and_exhausted_primary() {
        let data = json!({"rateLimits": {
            "primary": {"usedPercent": 100.0, "windowDurationMins": 300}, "secondary": null
        }});
        let res = parse("codex", &data).unwrap();
        assert_eq!(res.len(), 1);
        assert!((res[0].remaining.unwrap() - 0.0).abs() < 1e-6 && res[0].amount.is_none());
    }

    // agy：剩余比例边界 0/1 转百分比，RFC3339 含时区转 Unix 秒
    #[test]
    fn agy_converts_fraction_bounds_and_rfc3339_reset() {
        let data = json!({"command": {"data": {"groups": [{"name": "g1", "buckets": [
            {"window": "5h", "remaining_fraction": 0.0, "reset_time": "2026-01-01T00:00:00Z"},
            {"window": "7d", "remaining_fraction": 1.0, "reset_time": "2026-01-01T01:00:00+01:00"}
        ]}]}}});
        let res = parse("agy", &data).unwrap();
        assert_eq!(res.len(), 2);
        assert!((res[0].remaining.unwrap() - 0.0).abs() < 1e-6);
        assert!((res[1].remaining.unwrap() - 100.0).abs() < 1e-6);
        assert_eq!(
            (res[0].reset, res[1].reset),
            (Some(1_767_225_600), Some(1_767_225_600))
        );
    }

    // minimax：状态 1 解析 "8%" 并截断毫秒，状态 3 无限制跳过周窗
    #[test]
    fn minimax_parses_percent_and_skips_unlimited_weekly() {
        let data = json!({"base_resp": {"status_code": 0}, "model_remains": [{
            "current_interval_status": 1, "current_interval_used_percent": "8%",
            "end_time": 1_767_225_600_500_i64,
            "current_weekly_status": 3, "current_weekly_used_percent": "0%", "weekly_end_time": 0
        }]});
        let res = parse("minimax", &data).unwrap();
        assert_eq!(res.len(), 1);
        assert!((res[0].remaining.unwrap() - 92.0).abs() < 1e-6);
        assert_eq!(res[0].reset, Some(1_767_225_600));
    }

    // minimax：状态 2 用尽归零，与状态 1 周窗共存各自换算秒级重置时间
    #[test]
    fn minimax_handles_exhausted_interval_and_normal_weekly() {
        let data = json!({"base_resp": {"status_code": 0}, "model_remains": [{
            "current_interval_status": 2, "current_interval_used_percent": "100%",
            "end_time": 1_767_229_200_000_i64, "current_weekly_status": 1,
            "current_weekly_used_percent": "25%", "weekly_end_time": 1_767_830_400_000_i64
        }]});
        let res = parse("minimax", &data).unwrap();
        assert_eq!(res.len(), 2);
        assert!((res[0].remaining.unwrap() - 0.0).abs() < 1e-6);
        assert!((res[1].remaining.unwrap() - 75.0).abs() < 1e-6);
        assert_eq!(
            (res[0].reset, res[1].reset),
            (Some(1_767_229_200), Some(1_767_830_400))
        );
    }

    // 错误边界：minimax 非零状态码与未知 kind 均返回 Err
    #[test]
    fn rejects_minimax_nonzero_status_and_unknown_kind() {
        let err = json!({"base_resp": {"status_code": 1004}, "model_remains": []});
        assert!(parse("minimax", &err).is_err());
        assert!(parse("unknown", &json!({})).is_err());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn codex_dedupes_shared_pool_and_retains_nonstandard_windows() {
        let pool =
            json!({"limitId":"codex","secondary":{"usedPercent":52,"windowDurationMins":10080}});
        let r=parse("codex",&json!({"rateLimits":pool,"rateLimitsByLimitId":{"codex":pool,"other":{"primary":{"usedPercent":5,"windowDurationMins":90}}}})).unwrap();
        assert_eq!(r.len(), 2);
        assert_eq!((&*r[0].window, r[0].remaining), ("weekly", Some(48.)));
        assert_eq!(r[1].window, "90m");
    }
    #[test]
    fn currencies_and_grants_stay_separate() {
        let r=parse("deepseek",&json!({"is_available":true,"balance_infos":[{"currency":"CNY","total_balance":"7.00","granted_balance":"1.23","topped_up_balance":"5.77"},{"currency":"USD","total_balance":"0"}]})).unwrap();
        assert_eq!(r.len(), 2);
        assert_eq!(r[0].amount.as_deref(), Some("7.00"));
        assert_eq!(r[0].parts[0].1, "1.23");
        assert_eq!(r[1].remaining, None);
    }
    #[test]
    fn kimi_does_not_reconstruct_net_balance() {
        let v = json!({"code":0,"data":{"cash_balance":-2,"voucher_balance":4.2,"available_balance":4.2}});
        let r = parse("kimi-int", &v).unwrap();
        assert_eq!(r[0].amount.as_deref(), Some("4.2"));
        assert_eq!(r[0].currency.as_deref(), Some("USD"));
        assert_eq!(
            parse("kimi", &v).unwrap()[0].currency.as_deref(),
            Some("CNY")
        );
    }
    #[test]
    fn openrouter_unlimited_is_not_a_balance() {
        let usage = serde_json::from_str(r#"{"data":{"limit":null,"usage":3.14}}"#).unwrap();
        let r = parse("openrouter", &usage).unwrap();
        assert_eq!(r[0].window, "spent");
        let r = parse(
            "openrouter",
            &json!({"data":{"limit":10,"limit_remaining":3,"usage":7}}),
        )
        .unwrap();
        assert_eq!(r[0].pool, "keyBudget");
        assert_eq!(r[0].amount.as_deref(), Some("3"));
    }
    #[test]
    fn bad_inputs_never_show_as_zero() {
        for kind in [
            "codex",
            "agy",
            "deepseek",
            "kimi",
            "openrouter",
            "minimax",
            "siliconflow",
            "siliconflow-int",
        ] {
            assert!(parse(kind, &Value::Null).is_err());
        }
        assert!(parse(
            "codex",
            &json!({"rateLimits":{"primary":{"usedPercent":101}}})
        )
        .is_err());
        assert!(parse(
            "deepseek",
            &json!({"balance_infos":[{"currency":"USD","total_balance":"NaN"}]})
        )
        .is_err());
        assert!(parse("agy", &json!({"command":{"data":{"groups":[]}}})).is_err());
    }
    #[test]
    fn siliconflow_parses_cn_and_global_and_ignores_profile_fields() {
        let payload = json!({
            "code": 20000,
            "status": true,
            "data": {
                "id": "uid-secret",
                "name": "Alice",
                "email": "alice@example.com",
                "image": "https://example.com/avatar.png",
                "balance": "1.50",
                "chargeBalance": "8.50",
                "totalBalance": "10.00",
                "status": "normal"
            }
        });
        let cn = parse("siliconflow", &payload).unwrap();
        assert_eq!(cn.len(), 1);
        assert_eq!(cn[0].pool, "wallet");
        assert_eq!(cn[0].currency.as_deref(), Some("CNY"));
        assert_eq!(cn[0].amount.as_deref(), Some("10.00"));
        assert_eq!(cn[0].available, Some(true));
        assert_eq!(
            cn[0].parts,
            vec![
                ("gift".to_string(), "1.50".to_string()),
                ("cash".to_string(), "8.50".to_string())
            ]
        );
        let serialized = serde_json::to_string(&cn).unwrap();
        for leak in ["uid-secret", "Alice", "alice@example.com", "avatar.png"] {
            assert!(!serialized.contains(leak));
        }

        let global = parse("siliconflow-int", &payload).unwrap();
        assert_eq!(global[0].currency.as_deref(), Some("USD"));
        assert_eq!(global[0].available, Some(true));
    }
    #[test]
    fn siliconflow_rejects_bad_code_or_status_and_marks_non_normal_unavailable() {
        let mut bad_code = json!({
            "code": 20001,
            "status": true,
            "data": {"totalBalance": "5.00", "status": "normal"}
        });
        assert!(parse("siliconflow", &bad_code).is_err());

        bad_code["code"] = json!(20000);
        bad_code["status"] = json!(false);
        assert!(parse("siliconflow", &bad_code).is_err());

        bad_code["status"] = json!(true);
        bad_code["data"]["status"] = json!("frozen");
        let rows = parse("siliconflow", &bad_code).unwrap();
        assert_eq!(rows[0].available, Some(false));
    }
    #[test]
    fn rejects_empty_or_control_char_pool_and_window() {
        let blank_pool = json!({"command":{"data":{"groups":[{"name":"   ","buckets":[
            {"window":"5h","remaining_fraction":0.5,"reset_time":"2026-01-01T00:00:00Z"}
        ]}]}}});
        assert!(parse("agy", &blank_pool).is_err());

        let blank_window = json!({"command":{"data":{"groups":[{"name":"g1","buckets":[
            {"window":"  \t ","remaining_fraction":0.5,"reset_time":"2026-01-01T00:00:00Z"}
        ]}]}}});
        assert!(parse("agy", &blank_window).is_err());

        let ctrl_window = json!({"command":{"data":{"groups":[{"name":"g1","buckets":[
            {"window":"5h\n","remaining_fraction":0.5,"reset_time":"2026-01-01T00:00:00Z"}
        ]}]}}});
        assert!(parse("agy", &ctrl_window).is_err());
    }
}
