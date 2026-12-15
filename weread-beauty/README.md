# Kindle 微信读书网页版美化脚本（Kindle WeRead Beauty）

一套面向 **老款与新款 Kindle 浏览器**（同时兼容 **KPW1 / Kindle 7 / KPW2–3** 旧版 WebKit 与 **KPW5 / Scribe** 新版浏览器）的微信读书网页版美化方案，提供 **越狱 `.sh` 完整版** 与 **免越狱书签版** 两种部署方式。

---

## 核心功能一览

1. **全屏与视口锁定**：隐藏微信读书顶栏/侧栏/水印，锁定页面缩放，把屏幕留给正文。
2. **自定义字体 + 样字预览**：
   - 越狱版 / 局域网代理版：将 `.ttf` / `.otf` 字体放入 `weread-beauty/fonts/`，自动扫描并支持选字前先看样字（`春风明月，山水人家。`），随时切回原版字体。
   - 免越狱书签版：支持切换 Kindle 系统内置宋体 / 黑体 / 楷体 / 圆体 / 原版字体。
3. **实时排版设置与记忆**：
   - 轻点正文中间即可在底部展开面板，上方正文实时预览。
   - 支持调节：字号（12–28 pt）、独立加粗、行间距、段间距、首行缩进、去除空行、左右页边距（4–32 pt）、上下页边距（2–24 pt）、去除划线。
   - 自动保存设置，换章或换书后沿用上次排版。
4. **智能行边界分页 + 触控翻页**：
   - 计算段落与行高边界进行分页，避免底部文字被截成两半，宽图按页宽/页高自动缩放。
   - 页脚显示章节进度与 `本章 X / Y 页`。
   - 轻点左侧上一页、轻点中间展开/收起菜单、轻点右侧下一页（同样支持物理翻页键 / 键盘方向键）。
5. **定期全刷清残影**：可设置每 `0–20` 页全刷一次（`0` 关闭，`1` 每页全刷，推荐 `5`）。越狱版优先调用硬件 `eips -f` 叠加黑白闪屏，免越狱版使用黑白闪屏清残影。
6. **按需预取下章 & 恢复原版**：接近章末自动预取下一章；面板内可随时点击「恢复原版」，越狱版还可直接从书库点击「关闭微信读书美化」停止后台服务。

> **为什么同时兼容 KPW1 和 KPW5？**
> - 全部前端脚本严格使用 **ES5 + CSS 2.1** 编写（无 `let`/`const`/箭头函数/CSS 变量/Flexbox/Grid 依赖），老旧的 KPW1 WebKit 也能稳定运行。
> - 微信读书桌面版（`weread.qq.com/web/reader/`）正文是 `<canvas>` 渲染，而墨水屏版（`ink.weread.qq.com` → `weread.qq.com/wrwebsimplenjlogic/`）是纯 HTML DOM。越狱版代理默认引导至墨水屏 HTML 版，并由本地代理代为处理现代 HTTPS/TLS，**顺带解决老款 KPW1 浏览器因证书/TLS 过旧打不开网页的问题**；如果打开了桌面 Canvas 版，脚本也会自动切换为“桌面版辅助模式”并在面板提供一键跳转墨水屏版入口。

---

## 目录结构

```text
weread-beauty/
├── core/weread-beauty-core.js          # 共享 ES5 核心脚本
├── jailbreak/                          # 方案一：越狱 Kindle 完整版
│   ├── weread-beauty/                  # 拷入 Kindle 根目录 /mnt/us/weread-beauty/
│   │   ├── server.py                   # 零依赖本地反向代理 + 字体服务 + 硬件全刷
│   │   ├── weread-beauty-core.js
│   │   ├── fonts/                      # 放入 .ttf / .otf 字体文件
│   │   └── bin/
│   │       ├── start-daemon.sh
│   │       └── stop-daemon.sh
│   ├── documents/                      # 拷入 Kindle /mnt/us/documents/（KPW5 等支持 Scriptlet 的机型）
│   │   ├── 启动微信读书美化.sh
│   │   └── 关闭微信读书美化.sh
│   └── extensions/weread-beauty/       # 拷入 Kindle /mnt/us/extensions/（KPW1 等 KUAL 机型）
│       ├── config.xml
│       └── menu.json
├── bookmarklet/                        # 方案二：免越狱浏览器书签版
│   ├── bookmarklet-lite.txt            # 精简离线版（KPW1 / KPW5 通用，推荐）
│   ├── bookmarklet-full.txt            # 完整离线版（推荐 KPW5 / 新版浏览器）
│   ├── bookmarklet-loader.txt          # 超短局域网加载器
│   ├── install-bookmarklet.html        # 局域网一键安装辅助页
│   └── build-bookmarklets.js           # 重新构建/压缩脚本
└── tests/verify.js                     # ES5 兼容性与模拟 DOM 校验脚本
```

---

## 方案一：越狱 Kindle `.sh` 完整版（推荐，支持本地字体与书库启停）

### 前置条件
- Kindle 已越狱，且已安装 MobileRead 的 **Python 3** 包（KPW1/KPW5 通用；如果你不想在 Kindle 本机装 Python 3，可直接看下方“附加用法：电脑局域网代理模式”）。
- KPW5（5.16+ Winterbreak / Hotfix / `SH_Integration`）：支持直接从**书库**点击 `.sh` 文件运行。
- KPW1（5.4–5.6）：通过 **KUAL** 菜单启动和关闭。

### 安装步骤
1. 用数据线连接 Kindle 到电脑，打开 Kindle 磁盘根目录（即设备内的 `/mnt/us/`）。
2. 复制以下目录：
   - 将 `jailbreak/weread-beauty/` 整个文件夹复制到 Kindle 根目录 → `/mnt/us/weread-beauty/`
   - **KPW5 / 支持书库脚本的机型**：将 `jailbreak/documents/` 里的两个 `.sh` 复制到 Kindle 的 `documents/` 目录
   - **KPW1 / 使用 KUAL 的机型**：将 `jailbreak/extensions/weread-beauty/` 复制到 Kindle 的 `extensions/` 目录
3. **添加本地字体**：将你喜欢的 `.ttf` 或 `.otf` 字体（如仓耳今楷 05、霞鹜文楷、思源宋体等）放入 Kindle 的 `weread-beauty/fonts/` 目录。
4. 安全弹出 Kindle，连接 Wi-Fi：
   - **KPW5**：在书库直接点击 **「启动微信读书美化」**，浏览器会自动打开 `http://127.0.0.1:8795/` 并进入微信读书墨水屏登录页，微信扫码即可开始阅读。
   - **KPW1**：打开 KUAL → `WeRead Beauty (微信读书美化)` → `启动 / 重启微信读书美化`。
5. **增删字体后**：在书库（或 KUAL）重新点一次「启动微信读书美化」重启服务即可识别新字体。
6. **关闭 / 恢复原版**：在书库点击 **「关闭微信读书美化」**（或 KUAL 选择关闭）即可完全停止后台服务并恢复系统状态。

> **关于 KPW1 全屏隐藏地址栏**：默认使用 `app://com.lab126.browser`（最稳定、KPW1–KPW5 均不卡死）。如果你想在 KPW1 / Kindle 7 上尝试旧版 Mesquite 无地址栏模式，可在 `start-daemon.sh` 顶部加上 `WB_USE_MESQUITE=1`。

---

## 方案二：免越狱 Kindle 浏览器书签版（KPW1 & KPW5 均可直接使用）

无需越狱、无需安装任何插件，但受限于浏览器安全沙盒，无法隐藏原生地址栏或读取磁盘里的 `.ttf/.otf` 字体（可切换 Kindle 系统自带字体）。

### 安装步骤（推荐用电脑局域网辅助安装，免去手敲代码）
1. 在电脑终端进入 `weread-beauty/bookmarklet/` 目录，临时起一个静态页面服务：
   ```bash
   cd weread-beauty/bookmarklet
   python3 -m http.server 8088
   ```
2. 用 Kindle 浏览器打开 `http://<你的电脑局域网IP>:8088/install-bookmarklet.html`。
3. 根据机型选择书签：
   - **KPW1 / 通用**：长按/添加 **「微信读书美化(精简版)」**（对应 `bookmarklet-lite.txt`）为书签。
   - **KPW5**：也可以选择 **「微信读书美化(完整版)」**（对应 `bookmarklet-full.txt`），体验完整双面板与样字预览。
4. 在 Kindle 浏览器访问 **`https://ink.weread.qq.com/`**（推荐，墨水屏 HTML 版，排版控制最完整）或 `https://weread.qq.com/`，扫码登录并打开任意一本书。
5. 点击浏览器书签栏里刚才保存的书签，美化脚本立即生效；轻点正文中间打开排版设置，左右两侧翻页。

---

## 附加用法：免越狱 + 电脑局域网代理（兼得本地字体 + 解决 KPW1 HTTPS 证书问题）

如果你的 **KPW1 没有越狱**，或者因为老系统根证书过期打不开 `https://ink.weread.qq.com`，可以直接在电脑上运行同一套 `server.py`：

```bash
cd weread-beauty/jailbreak/weread-beauty
python3 server.py --lan --port 8795
```

1. 把 `.ttf`/`.otf` 字体放进电脑的 `weread-beauty/jailbreak/weread-beauty/fonts/`。
2. 用 Kindle（KPW1 或 KPW5）浏览器访问 `http://<你的电脑局域网IP>:8795/`。
3. 无需越狱、无需点击书签，即可获得完整自动注入、本地字体样字预览、且 KPW1 也能流畅访问。

---

## 本地开发与自检

修改源码后，运行以下命令重新打包并做严格 ES5 兼容性校验：

```bash
node bookmarklet/build-bookmarklets.js
node tests/verify.js
```
