#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="/home/timmy/mathstudy"
cd "$PROJECT_DIR"

echo ">>> [1/4] 检查并安装 Tauri Linux 桌面编译依赖..."
if ! pkg-config --exists webkit2gtk-4.1 gtk+-3.0 librsvg-2.0; then
  echo "检测到缺少 GTK / WebKitGTK 开发包，即将执行 sudo apt install（需要输入系统密码）："
  sudo apt-get update
  sudo apt-get install -y \
    libwebkit2gtk-4.1-dev \
    libgtk-3-dev \
    librsvg2-dev \
    libayatana-appindicator3-dev \
    patchelf \
    build-essential
fi

echo ">>> [2/4] 加载 Rust 环境并编译 Linux 原生桌面版 (.deb & binary)..."
if [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi
npm run build
npx tauri build

echo ">>> [3/4] 安装二进制与桌面快捷方式到本机..."
mkdir -p "$HOME/.local/bin" "$HOME/.local/share/applications" "$HOME/.local/share/icons/hicolor/256x256/apps" "$PROJECT_DIR/releases"

cp "$PROJECT_DIR/src-tauri/target/release/mathstudy" "$HOME/.local/bin/mathstudy"
chmod +x "$HOME/.local/bin/mathstudy"
cp "$PROJECT_DIR/src-tauri/icons/128x128@2x.png" "$HOME/.local/share/icons/hicolor/256x256/apps/mathstudy.png"

cat > "$HOME/.local/share/applications/mathstudy.desktop" <<'DESKTOP'
[Desktop Entry]
Type=Application
Name=沪数研习
GenericName=上海高考数学智能工作台
Comment=上海高考数学试卷切题、错题规范解析与科学组卷系统
Exec=/home/timmy/.local/bin/mathstudy
Icon=mathstudy
Terminal=false
Categories=Education;Science;Math;
Keywords=Math;Shanghai;Gaokao;Study;
StartupNotify=true
DESKTOP

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$HOME/.local/share/applications" || true
fi

DEB_FILE=$(find "$PROJECT_DIR/src-tauri/target/release/bundle/deb" -name "*.deb" | head -n 1 || true)
if [ -n "$DEB_FILE" ]; then
  cp "$DEB_FILE" "$PROJECT_DIR/releases/"
  echo ">>> .deb 安装包已保存至: $PROJECT_DIR/releases/$(basename "$DEB_FILE")"
fi

echo ">>> [4/4] 安装完成！现在可以从系统应用菜单启动「沪数研习」，或直接运行 ~/.local/bin/mathstudy。"
