# QuotaPip

**Leave a little room for what’s next.** A lightweight, local-first floating window & companion app for AI allowances and token usage on **Windows & macOS**.

[简体中文](README.zh-CN.md) · [Product Page](https://huhappy318-coder.github.io/QuotaPip/) · [Downloads](https://github.com/huhappy318-coder/QuotaPip/releases) · [Developer · liuchenlu.com](https://liuchenlu.com) · [Security](SECURITY.md)

![Preview of welcome screen, Chinese light glance and English dark glance with synthetic data](artwork/preview.png)

## Creator

- **Independent developer**: Liu Chenglu (刘橙绿)
- **Website**: [https://liuchenlu.com](https://liuchenlu.com)
- **Repository**: [https://github.com/huhappy318-coder/QuotaPip](https://github.com/huhappy318-coder/QuotaPip)

## Highlights

- **Floating window & Pip orb (Always on Top)**: Stay in flow while coding or writing — glance at tight limits without switching windows. Includes edge snapping, optional idle dim, fullscreen retreat, scroll switching, and right-click privacy mode.
- **Multi-provider glance**: Codex, SuperGrok (macOS experimental), Antigravity, MiniMax (CN / Global), DeepSeek, Kimi (CN / Global), OpenRouter, SiliconFlow (CN / Global), and local manual credits.
- **Local token usage (7 & 30 days)**: Opt-in local counters only (chat bodies are skipped), compact/exact toggle, project basename breakdown, and formula-safe CSV export.
- **Privacy & lightweight native footprint**: One-click privacy masking (`⇧⌥⌘P` / `⌘P` / `Ctrl+P`), OS Keychain storage, zero cloud accounts, zero telemetry, ~3.7 MB app bundle.

![Token usage view in English dark mode with synthetic data](artwork/tokens-en.png)

## Download (`v1.0.0-rc.2`)

Grab installers and `SHA256SUMS.txt` from **[GitHub Releases](https://github.com/huhappy318-coder/QuotaPip/releases/latest)**:
- **macOS (`arm64`)**: `QuotaPip-v1.0.0-rc.2-macos-arm64.dmg` (4.15 MB) / `.zip` (3.70 MB)
- **Windows (`x64`)**: `QuotaPip_1.0.0-rc.2_x64-setup.exe` (NSIS installer, ~2.34 MB)
- **Launch film**: `QuotaPip-v1.0.0-rc.2-launch-promo-16x9.mp4` (1080p, 25s)

> **Unsigned beta notice**: This release is not yet code-signed with an Apple Developer ID or Windows EV certificate.
> - **macOS**: Right-click → **Open**, or run `xattr -cr /Applications/QuotaPip.app`.
> - **Windows**: Click **More info → Run anyway** on the SmartScreen prompt.

## Development

```bash
pnpm install
pnpm test
pnpm test:ui
cd src-tauri && cargo test --locked
pnpm tauri dev
```

Independent project, not affiliated with any AI provider. See [SECURITY.md](SECURITY.md) and [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
