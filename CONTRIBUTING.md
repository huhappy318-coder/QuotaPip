# Contributing to QuotaPip

Read [the product decisions](产品规划/00-决策摘要.md), [build instructions](README.md#build-and-test) and [security notes](SECURITY.md) first. This is a local preview. There is no public repository or approved license yet.

## Adding a provider

1. Cite an official data contract, terms, plan, region, units, quota pool and refresh policy. Explain what the provider does not expose. A compatible chat endpoint says nothing about billing access.
2. Document the precise data flow and required permissions. Prefer user-scoped queries. If a stable authorized path is missing, use a fixed official link. Never ask for browser cookies, raw session logs or an admin token by default.
3. Register fixed destinations or CLI arguments in `src-tauri/src/transport.rs`. Preserve time and output limits, redirect rejection and site separation. No arbitrary host, command or plugin code from the UI.
4. In `src-tauri/src/source.rs`, normalize one record per pool, period and unit. Preserve unknowns, separate spend from remaining budget, and omit unsupported windows. Add entirely synthetic examples for normal, exhausted, revoked, unexpected and incomplete responses.
5. Update `ui/model.js`, `ui/labels.js` and `ui/view.js` with both languages. Provide an accessible name, a clear authorization step, a manual fallback and a way to disconnect. Update both READMEs and the feasibility table.

## Review checklist

- Run the Rust tests, Clippy, formatting, Node tests and both browser workflows. Exercise a real desktop build on each claimed platform. Record anything missing.
- Use demo mode for screenshots. Check 336-pixel width, 200% scaling, light and dark themes, keyboard navigation, reduced motion, private mode, a failed refresh and a revoked key.
- Inspect changes for local paths, secrets, signing files, unredacted provider payloads and personal data. Keep generated targets and binaries out of source control.
- Provide reproducible steps and limitations. Public distribution requires separate authorization.
