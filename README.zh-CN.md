# 余量獭 · QuotaPip

**给下一件事，留点余量。** Windows & macOS 双端原生轻量 AI 额度与本机 Token 桌面悬浮窗伴侣。

[English](README.md) · [在线介绍页](https://huhappy318-coder.github.io/QuotaPip/) · [下载 Releases](https://github.com/huhappy318-coder/QuotaPip/releases) · [开发者主页 · liuchenlu.com](https://liuchenlu.com) · [安全边界](SECURITY.md)

![真实前端的欢迎页、中文浅色总览和英文深色总览，数值均为虚构](artwork/preview.png)

## 开发者

- **独立开发者**：刘橙绿
- **个人网站**：[https://liuchenlu.com](https://liuchenlu.com)
- **开源仓库**：[https://github.com/huhappy318-coder/QuotaPip](https://github.com/huhappy318-coder/QuotaPip)

## 核心特性

1. **悬浮窗模式 & 皮皮悬浮球（始终置顶）**：写代码、做文档无需切屏，桌面悬浮球与悬浮窗始终置于工作窗口之上；支持三档大小、边缘吸附、闲置淡化、全屏自动退避、滚轮切账号与右键一键隐私。
2. **多池同屏 · 瓶颈优先**：支持 Codex、SuperGrok（macOS 实验性）、反重力（Antigravity）、MiniMax（中国站 / 国际站）、DeepSeek、Kimi（中国站 / 国际站）、OpenRouter、SiliconFlow（中国站 / 国际站）与手填赠额，自动凸显 5 小时紧约束窗口。
3. **本机 Token 趋势（7 天 / 30 天）**：只读取计量字段，绝不读取对话正文；支持中文万/亿与精确整数切换、按项目分布（隐私模式隐藏）、公式安全 CSV 导出。
4. **一键隐私遮蔽 · 零云端上传**：快捷键 `⇧⌥⌘P`（全局）或 `⌘P`/`Ctrl+P`（面板内）瞬间遮蔽面板、浮球、托盘与新通知中的全部数字；密钥仅存系统钥匙串，无云端账号、无遥测。

![Token 用量中文浅色视图（虚构数据）](artwork/tokens-zh.png)

## 下载与首次打开（`v1.0.0-rc.2`）

前往 **[GitHub Releases](https://github.com/huhappy318-coder/QuotaPip/releases/latest)** 下载：
- **macOS（Apple Silicon `arm64`）**：`QuotaPip-v1.0.0-rc.2-macos-arm64.dmg`（4.15 MB）或 `.zip`（3.70 MB）
- **Windows（`x64`）**：`QuotaPip_1.0.0-rc.2_x64-setup.exe`（NSIS 安装包，约 2.34 MB）
- **宣传片**：`QuotaPip-v1.0.0-rc.2-launch-promo-16x9.mp4`（1080p，25 秒）
- **校验文件**：`SHA256SUMS.txt`

> **公测版无签名提示说明**：当前版本未购买商业代码签名证书 / Apple Developer ID 公证。
> - **macOS**：首次打开如提示“无法验证开发者”，请右键应用选择 **打开**，或在终端运行 `xattr -cr /Applications/QuotaPip.app`。
> - **Windows**：如 SmartScreen 提示“Windows 已保护你的电脑”，请点 **更多信息 → 仍要运行**。

## 本地开发与构建

```bash
pnpm install
pnpm test
pnpm test:ui
cd src-tauri && cargo test --locked
pnpm tauri dev
```

独立产品，不代表各 AI 服务商官方。许可证见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)，安全边界见 [SECURITY.md](SECURITY.md)。
