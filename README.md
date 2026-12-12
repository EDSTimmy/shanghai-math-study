# 沪数研习 · 上海高考数学智能学习工作台（Tauri v2 跨端原生版）

基于 **Tauri v2 + Rust + React + TypeScript + Material You (FlClash 风格)** 构建的跨平台本地数学学习应用，同时支持 **Linux 桌面原生运行** 与 **Android (arm64-v8a，红米 Note 13 竖/横屏深度适配)**。

## 核心功能

1. **试卷切题与上海考纲 64 考点归类**：
   - 上传试卷 PDF，整卷 1 次请求完成全卷切分、LaTeX 还原、配图归一化框定位裁切（`pdfjs-dist` 端侧高精度裁图）及知识点归类。
   - 严格映射至**沪教版 2020 新教材 14 大模块 / 64 个二级考点**，支持人工校对微调。
2. **错题拍照诊断、上海规范解析与精确图解**：
   - 支持相机拍照/相册选图，自动识别题干与手写卡壳处错因（5 类科学错因）。
   - 严格按上海高考踩分规范生成解析，内置端侧 `mathjs` 数值/求导验算与可选云端 Python 验算。
   - 严禁文生图糊弄数学图：2D 函数/解析几何采用**声明式矢量 SVG**，3D 立体几何采用**零 WebGL 轻量化 Canvas 透视引擎**（支持拖拽旋转、俯视/正视/等轴切换）。
3. **科学学情诊断与定制强化卷**：
   - 融合 **FSRS 遗忘曲线 + 错因调制 BKT 贝叶斯知识追踪 + 50 条上海考纲前置依赖图 DAG + IRT 2PL 最近发展区/交错组卷**。
   - 支持对薄弱母题执行「AI 同构变式改编 + 独立上下文重做 + 双重验算闭环」，并一键导出 A4 空白卷/解析卷。
4. **双模式 AI 通道（彻底规避自动爬虫封号风险）**：
   - **官方 Gemini API 模式**：原生 Rust `reqwest` 直连 `v1beta/interactions`，默认使用 Free Tier 0 元可用的 `gemini-4-hydrogen`，支持自定义 HTTP/SOCKS5 代理。
   - **半自动剪贴板桥接模式**：一键打包规范 Prompt，人工复制粘贴至网页/App 版 Gemini 后回填解析入库，零费用、零风控。

## 构建与安装

- **Android APK（红米 Note 13 arm64-v8a）**：已签名产物位于 `releases/shanghai-math-study-arm64.apk`。
- **Linux 桌面版安装**：在终端运行 `chmod +x install_linux.sh && ./install_linux.sh` 即可自动完成依赖检查、编译及桌面菜单安装。
- **单元测试**：`npm run test`
