# 余量獭 · QuotaPip

**给下一件事，留点余量。** 在 Mac 菜单栏或 Windows 托盘里查看 AI 余额、订阅额度和本机 Token 用量。

[English](README.md) · [在线介绍页](https://huhappy318-coder.github.io/QuotaPip/) · [下载 Releases](https://github.com/huhappy318-coder/QuotaPip/releases/tag/v1.1.0) · [开发者主页 · liuchenlu.com](https://liuchenlu.com) · [安全边界](SECURITY.md)

## 下载与首次打开 · [v1.1.0](https://github.com/huhappy318-coder/QuotaPip/releases/tag/v1.1.0)

| 系统 | 安装包 |
| --- | --- |
| macOS 12+ · Apple Silicon | [DMG](https://github.com/huhappy318-coder/QuotaPip/releases/download/v1.1.0/QuotaPip-v1.1.0-macos-arm64-notarized.dmg) (3.93 MiB) · [ZIP](https://github.com/huhappy318-coder/QuotaPip/releases/download/v1.1.0/QuotaPip-v1.1.0-macos-arm64-notarized.zip) (3.75 MiB) |
| Windows 10 / 11 · x64 | [EXE](https://github.com/huhappy318-coder/QuotaPip/releases/download/v1.1.0/QuotaPip_1.1.0_x64-setup.exe) (2.41 MiB) |

[v1.1.0-SHA256SUMS.txt](https://github.com/huhappy318-coder/QuotaPip/releases/download/v1.1.0/v1.1.0-SHA256SUMS.txt) · [1080p](https://github.com/huhappy318-coder/QuotaPip/releases/download/v1.1.0/QuotaPip-desktop-demo-1080p.mp4) 桌面演示（早期版本，模拟数据）

**Mac** 请下载文件名含「notarized」的 DMG 或 ZIP。两者内的应用均已使用 Developer ID 签名并通过 Apple 公证。原临时签名版保留供存档。

**Windows** 安装包尚未签名，系统可能提示「未知发布者」。安装前请核对上方的 SHA-256 校验值。

<img src="docs/screens/zh-home.png" alt="剩余额度（模拟数据）" width="31%"> <img src="docs/screens/zh-stats.png" alt="本机用量（模拟数据）" width="31%"> <img src="docs/screens/zh-plan.png" alt="预算和用量建议（模拟数据）" width="31%">

## 用量与规划

**你的额度能用到下次重置吗？** 打开「规划」，就能看到各个周期分别建议用多少。

- **首次接入**　先看哪些工具能查额度、哪些只统计本机用量。确认后批量连接，也可以让自己的 Agent 生成不含密钥的配置。
- **规划与预测**　按剩余时间给出未来 1 小时或 24 小时的用量参考。日、周、月预算可设置最低保留量。积累足够读数后才显示耗尽预测。
- **本机统计**　按日期、工具、模型或项目筛选 Token 用量，导出 CSV、JSON 或周报、月报。
- **桌面提醒**　暖白和松绿配色。Mac 浮球会在余量偏低时变换表情，Windows 从系统托盘打开面板。共享屏幕前可一键隐藏数字。

可查 Codex、Antigravity、MiniMax 等订阅额度，以及 DeepSeek、Kimi、OpenRouter、SiliconFlow 等账户余额。Mac 上还可试用 SuperGrok 额度查询。Claude Code 支持本机统计。密钥由系统凭据库保管。

## 开发者

- **独立开发者**：刘橙绿
- **个人网站**：[https://liuchenlu.com](https://liuchenlu.com)
- **开源仓库**：[https://github.com/huhappy318-coder/QuotaPip](https://github.com/huhappy318-coder/QuotaPip)

## 本地开发与构建

```bash
pnpm install
pnpm test
pnpm test:ui
cd src-tauri && cargo test --locked
pnpm tauri dev
```

独立产品，不代表各 AI 服务商官方。许可证见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)，安全边界见 [SECURITY.md](SECURITY.md)。
