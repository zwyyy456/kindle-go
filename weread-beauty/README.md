# Kindle 微信读书网页版美化脚本（Kindle WeRead Beauty）

一套面向 **老款与新款 Kindle 浏览器**（同时兼容 **KPW1 / Kindle 7 / KPW2–3** 旧版 WebKit 与 **KPW5 / Scribe** 新版浏览器）的微信读书网页版美化方案，提供 **越狱 `.sh` 完整版** 与 **免越狱书签版** 两种部署方式。

---

## 墨水屏版阅读

微信读书的部分墨水屏书页逐字定位，并依赖网页专用字体。美化脚本在这些页面保留原生文字层、工具栏和分页，避免移出原容器后出现错字或白屏。

完整版点底部「排版」打开设置。右上角「关闭美化」恢复微信读书原来的字体与分页，保留已保存的设置。点底部「美化」重新开启。目录和书架可从阅读页底部直接打开。

- **字体** 统一列出原版、设备字体和代理提供的扩展字体。同名时只显示设备字体，之前选中的同名扩展字体也会切换到设备字体。选择「原版」只还原字体。按钮使用统一字形，正文即时预览。字体选择按设备字体族名或扩展字体名保存在当前浏览器、当前地址的本地存储中。
- **字号和字重** 点微信读书底部的「字体」调整字号。字重分为 0–5 档，0 保留原笔画，之后每档增加 0.2 CSS 像素描边。旧版开启「加粗」时初始为 2 档。
- **行距、段间距和边距** 行距为 1.2–2.2 倍，段间距为 0–3 个字高，四边统一调整为 2–28 pt。默认值分别为 1.5 倍、1 字和 10 pt。
- **段首缩进** 选择「两格」后，正文每段开头缩进两个汉字的宽度，跨页续行顶格。选择「原版」恢复网页设置。上述段落设置作用于网页的段落元素，图片和仅用换行符分隔的内容不单独识别。
- **应用排版** 换字体时先在原有字位上预览。更换字体或修改行距、段间距、段首缩进、边距后，点左上角「应用排版」保存并重载当前书页。微信读书会重新计算字位、分页并恢复阅读位置。同一段可能出现在不同页。关闭美化会放弃未应用的修改。
- **显示** 可手动全刷。浏览器支持标准全屏接口时，脚本请求同时隐藏导航栏。是否收起地址栏由浏览器决定。

选择设备字体后，脚本在微信读书替换正文层之前准备好新页字形。切回原版、扩展字体或关闭美化时恢复原生替换行为。已选的扩展字体会在进入正文时预加载，首次使用仍需下载。

精简版在底部工具栏点击「加粗」或「常规」，用微信读书的「字体」按钮调整字号。

### 添加自己的墨水屏正文字体

从仓库根目录执行以下命令，生成设备字体显示所需的对照表。准备工作需要 Python 3.9+ 和 fontTools，运行代理无需安装 fontTools。

```bash
python3 -m venv /tmp/weread-font-env
/tmp/weread-font-env/bin/python -m pip install fonttools==4.60.2
/tmp/weread-font-env/bin/python weread-beauty/prepare_ink_font.py --system
```

刷新完整版代理页面后，脚本按原字位显示设备字体，无需提取 Kindle 字体文件。[设备字体族名](https://bookfere.com/post/449.html/comment-page-1)分别为 `STSong`、`STKai`、`STHeiti`。若设备未安装某款字体或浏览器无法调用，可能显示默认字体。Kindle 本机代理需将生成的 `fonts/ink/fzys-v1.table` 一并复制到设备对应目录。对照表缺失、校验失败或浏览器不支持 MutationObserver 时不提供这三个选项。

扩展字体会保留源字体中的常用拉丁字母、数字和标点。用旧版工具生成的 WOFF 需要重新生成才能补上这些字形。

可选的扩展字体需要有权修改并在局域网提供的静态中文 TTF 或 OTF。另行执行以下命令。

```bash
/tmp/weread-font-env/bin/python weread-beauty/prepare_ink_font.py "/path/to/font.ttf" "我的楷体"
```

工具下载并校验微信读书的公开参考字体，只读取字形对应关系，不需要书籍或账号。可用 `--reference` 指定同版本的本地参考文件，用 `--license-file` 嵌入字体许可。版本校验失败时不会覆盖现有结果。

生成的 `jailbreak/weread-beauty/fonts/ink/我的楷体.woff` 只用于匹配的墨水屏文字层。电脑代理刷新书页即可使用，Kindle 本机代理需将生成文件复制到设备的 `weread-beauty/fonts/ink/`。删除相应 WOFF 并刷新即可移除。普通字体直接放入上层 `fonts/` 只适用于普通段落，不适用于逐字定位页面。首次加载需下载字体；缺字由网页原字体补齐。

## 普通段落页面的排版功能

1. **网页全屏与视口锁定**：隐藏微信读书页面内的工具栏。完整版在浏览器提供全屏接口时，可从排版设置点击「全屏」。原生地址栏是否收起由浏览器决定。
2. **自定义字体 + 样字预览**：
   - 部分章节需要网页字体才能正确显示汉字。普通段落若依赖网页字体，会保留原字体，仍可调节字号、行距和边距。其他章节沿用上次选择的字体。
   - 越狱版 / 局域网代理版：将 `.ttf` / `.otf` 字体放入 `weread-beauty/fonts/`，自动扫描并支持选字前先看样字（`春风明月，山水人家。`），随时切回原版字体。
   - 免越狱书签版：支持切换 Kindle 系统内置宋体 / 黑体 / 楷体 / 圆体 / 原版字体。
3. **实时排版设置与记忆**：
   - 轻点正文中间即可在底部展开面板，上方正文实时预览。
   - 支持调节：字号（12–28 pt）、独立加粗、行间距、段间距、段首缩进、去除空行、左右页边距（4–32 pt）、上下页边距（2–24 pt）、去除划线。
   - 自动保存设置，换章或换书后沿用上次排版。
4. **智能行边界分页 + 触控翻页**：
   - 计算段落与行高边界进行分页，避免底部文字被截成两半，宽图按页宽/页高自动缩放。
   - 页脚显示章节进度与 `本章 X / Y 页`。
   - 轻点左侧上一页、轻点中间展开/收起菜单、轻点右侧下一页（同样支持物理翻页键 / 键盘方向键）。
5. **定期全刷清残影**：可设置每 `0–20` 页全刷一次（`0` 关闭，`1` 每页全刷，推荐 `5`）。越狱版优先调用硬件 `eips -f` 叠加黑白闪屏，免越狱版使用黑白闪屏清残影。
6. **按需预取下章 & 恢复原版**：接近章末自动预取下一章；面板内可随时点击「恢复原版」，越狱版还可直接从书库点击「关闭微信读书美化」停止后台服务。

> **为什么同时兼容 KPW1 和 KPW5？**
> - 全部前端脚本严格使用 **ES5 + CSS 2.1** 编写（无 `let`/`const`/箭头函数/CSS 变量/Flexbox/Grid 依赖），老旧的 KPW1 WebKit 也能稳定运行。
> - 微信读书桌面版（`weread.qq.com/web/reader/`）正文是 `<canvas>` 渲染，而墨水屏版（`ink.weread.qq.com` → `weread.qq.com/wrwebsimplenjlogic/`）可能是逐字定位的 HTML 页面。越狱版代理默认引导至墨水屏 HTML 版，并由本地代理代为处理现代 HTTPS/TLS，**顺带解决老款 KPW1 浏览器因证书/TLS 过旧打不开网页的问题**；如果打开了桌面 Canvas 版，脚本也会自动切换为“桌面版辅助模式”并在面板提供一键跳转墨水屏版入口。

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
3. **添加本地字体**：参阅上方「添加自己的墨水屏正文字体」，把生成的 WOFF 复制到设备的 `weread-beauty/fonts/ink/`。
4. 安全弹出 Kindle，连接 Wi-Fi：
   - **KPW5**：在书库直接点击 **「启动微信读书美化」**，浏览器会自动打开 `http://127.0.0.1:8795/` 并进入微信读书墨水屏登录页，微信扫码即可开始阅读。
   - **KPW1**：打开 KUAL → `WeRead Beauty (微信读书美化)` → `启动 / 重启微信读书美化`。
5. **增删字体后**：在书库（或 KUAL）重新点一次「启动微信读书美化」重启服务即可识别新字体。
6. **关闭 / 恢复原版**：在书库点击 **「关闭微信读书美化」**（或 KUAL 选择关闭）即可完全停止后台服务并恢复系统状态。

> **关于 KPW1 全屏隐藏地址栏**：默认使用 `app://com.lab126.browser`（最稳定、KPW1–KPW5 均不卡死）。如果你想在 KPW1 / Kindle 7 上尝试旧版 Mesquite 无地址栏模式，可在 `start-daemon.sh` 顶部加上 `WB_USE_MESQUITE=1`。

---

## 方案二：免越狱 Kindle 浏览器书签版（KPW1 & KPW5 均可直接使用）

无需越狱、无需安装任何插件，但受限于浏览器安全沙盒，无法强制隐藏原生地址栏或读取磁盘里的 `.ttf/.otf` 字体（可切换 Kindle 系统自带字体）。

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
4. 在 Kindle 浏览器访问 **`https://ink.weread.qq.com/`**（墨水屏版）或 `https://weread.qq.com/`，扫码登录并打开任意一本书。
5. 点击浏览器书签栏里刚才保存的书签，若浏览器支持执行脚本书签，请按上方对应页面的说明操作。

---

## 附加用法：免越狱 + 电脑局域网代理（兼得本地字体 + 解决 KPW1 HTTPS 证书问题）

如果你的 **KPW1 没有越狱**，或者因为老系统根证书过期打不开 `https://ink.weread.qq.com`，可以直接在电脑上运行同一套 `server.py`：

```bash
cd weread-beauty/jailbreak/weread-beauty
python3 server.py --lan --port 8795
```

1. 按上方「添加自己的墨水屏正文字体」准备需要的字体。
2. 用 Kindle（KPW1 或 KPW5）浏览器访问 `http://<你的电脑局域网IP>:8795/`。
3. 无需越狱、无需点击书签，即可获得完整自动注入、本地字体样字预览、且 KPW1 也能流畅访问。

---

## 本地开发与自检

修改源码后，运行以下命令重新打包并做严格 ES5 兼容性校验：

```bash
node bookmarklet/build-bookmarklets.js
node tests/verify.js
```
