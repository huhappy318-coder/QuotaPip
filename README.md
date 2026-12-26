# QuotaPip

**Leave a little room for what’s next.** Track AI limits, balances and local token usage from the Mac menu bar or Windows system tray.

[简体中文](README.zh-CN.md) · [Product Page](https://huhappy318-coder.github.io/QuotaPip/) · [Downloads](https://github.com/huhappy318-coder/QuotaPip/releases/tag/v1.1.0) · [Developer · liuchenlu.com](https://liuchenlu.com) · [Security](SECURITY.md)

## Download · [v1.1.0](https://github.com/huhappy318-coder/QuotaPip/releases/tag/v1.1.0)

| Platform | Installer |
| --- | --- |
| macOS 12+ · Apple Silicon | [DMG](https://github.com/huhappy318-coder/QuotaPip/releases/download/v1.1.0/QuotaPip-v1.1.0-macos-arm64-notarized.dmg) (3.93 MiB) · [ZIP](https://github.com/huhappy318-coder/QuotaPip/releases/download/v1.1.0/QuotaPip-v1.1.0-macos-arm64-notarized.zip) (3.75 MiB) |
| Windows 10 / 11 · x64 | [EXE](https://github.com/huhappy318-coder/QuotaPip/releases/download/v1.1.0/QuotaPip_1.1.0_x64-setup.exe) (2.41 MiB) |

[v1.1.0-SHA256SUMS.txt](https://github.com/huhappy318-coder/QuotaPip/releases/download/v1.1.0/v1.1.0-SHA256SUMS.txt) · [1080p](https://github.com/huhappy318-coder/QuotaPip/releases/download/v1.1.0/QuotaPip-desktop-demo-1080p.mp4) walkthrough (earlier release, sample data)

**Mac** — Choose the DMG or ZIP marked “notarized”. Both contain the same Developer ID–signed app, notarized by Apple. The original ad hoc builds remain available for reference.

**Windows** — The installer is unsigned. Windows may show an unknown publisher warning. Verify the SHA-256 digest before installing.

<img src="docs/screens/en-home.png" alt="Quota left (sample data)" width="31%"> <img src="docs/screens/en-stats.png" alt="Local usage (sample data)" width="31%"> <img src="docs/screens/en-plan.png" alt="Budget and pacing (sample data)" width="31%">

## Usage and planning

**Will your quota last until the next reset?** Open Plan to see a separate allowance for each window.

- **Setup** shows which tools can report quota, track usage locally or only be detected. Review permissions before connecting. Your agent can prepare a key-free setup file.
- **Planning** suggests how much to use in the next hour or 24 hours. Set a reserve for daily, weekly or monthly budgets. Forecasts appear once there are enough readings.
- **Usage** lets you filter local tokens by date, tool, model or project. Export CSV, JSON, weekly or monthly reports.
- **Desktop** brings a warm cream and pine palette. Pip on Mac reacts to your low-quota threshold. Windows opens from the system tray. Hide readings when sharing your screen.

Check limits for Codex, Antigravity and MiniMax, and balances for DeepSeek, Kimi, OpenRouter and SiliconFlow. SuperGrok quota is experimental on Mac. Claude Code supports local usage tracking. API keys stay in the system credential store.

## Creator

- **Independent developer**: Liu Chenglu (刘橙绿)
- **Website**: [https://liuchenlu.com](https://liuchenlu.com)
- **Repository**: [https://github.com/huhappy318-coder/QuotaPip](https://github.com/huhappy318-coder/QuotaPip)

## Development

```bash
pnpm install
pnpm test
pnpm test:ui
cd src-tauri && cargo test --locked
pnpm tauri dev
```

Independent project, not affiliated with any AI provider. See [SECURITY.md](SECURITY.md) and [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
