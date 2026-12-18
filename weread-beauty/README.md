# Kindle 微信读书网页版美化脚本（Kindle WeRead Beauty）

面向 Kindle 的微信读书网页版美化方案，支持越狱独立版、旧版 Python 本机代理、免越狱局域网代理和书签脚本。

**越狱独立版** 请看[安装、使用和真机测试说明](standalone/README.md)。使用系统自带浏览器直连官方墨水屏书架，提供全屏、排版和可选的 MTK 12 步硬件翻页动画。已在 KPW5 5.19.2 验证全屏和翻页，其他设备按实际能力启用。全屏和硬件动画使用 KOReader 的运行库，无需安装下文的代理。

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

选择设备字体后，脚本在微信读书替换正文层之前准备好新页字形。切回原版、扩展字体或关闭美化时恢复原生替换行为。打开字体菜单只显示名称。点选扩展字体预览或恢复已保存的扩展字体时，浏览器才会按需加载这一款字体。原版、设备字体和关闭美化时均不请求扩展字体。

### KPW1–KPW4 模拟翻页

适用于微信读书墨水屏版逐字排版的正文页。用浏览器分段揭开新页，保留微信读书原有的分页和点击行为。KPW5 独立版继续使用硬件 WIPE。

- **只试翻页**　浏览器能保存和执行 `javascript:` 书签时，保存[安装页](bookmarklet/install-bookmarklet.html)里的「微信读书模拟翻页」链接，或将[短书签](bookmarklet/bookmarklet-wipe.txt)整行作为书签地址。在[官方墨水屏书架](https://weread.qq.com/wrwebsimplenjlogic/shelf)打开一本书，运行书签后点选档位。再次运行可切换。整页重载后需要重新运行。这个书签无需 Python、Go、代理或额外浏览器。
- **已有完整版**　更新脚本后在书内点「排版 → 模拟翻页」。使用旧版越狱代理时，可将新版 `jailbreak/weread-beauty/weread-beauty-core.js` 覆盖到 Kindle 的 `weread-beauty/` 目录，重启插件并重新打开书页。使用 Go 局域网版时需要重新构建、重启服务并刷新页面。只能收藏当前网址的浏览器可沿用这些已有入口。
- **档位**　默认关。建议 KPW1 从 4 步开始，KPW2 试 4 或 6 步，KPW3、KPW4 试 6 或 8 步。选中立即生效，无需应用排版。两个书签共用同一站点的本地设置 `wb_ink_wipe_steps_v1`，不会同步给其他设备。选择「关」停用。清除站点数据或遇到无效值时恢复关闭。无法写入本地存储时仅当前页生效。
- **真机检查**　在同一章内点右侧三分之一或下一页按钮，新页从右向左展开。点左侧或上一页按钮则方向相反。再试连续点击、打开菜单、跨章和关闭动画。每步间隔约 60 毫秒，浏览器和屏幕可能合并刷新。慢加载、旧页含图片、正文未换层或内容相同等情况下会跳过动画。残影明显时降低步数或关闭，完整版也可点「全刷」。机型建议尚待真机验证。

从 `weread-beauty/` 运行 `node bookmarklet/build-bookmarklets.js` 同步脚本，再运行 `node tests/verify.js`。用 `CHROME="/path/to/chromium" sh tests/ink-wipe.sh` 在桌面临时浏览器配置中验证两个书签、方向、步数和取消行为。

### 添加自己的墨水屏正文字体

从仓库根目录执行以下命令，生成设备字体显示所需的对照表。准备工作需要 Python 3.9+ 和 fontTools，运行代理无需安装 fontTools。

```bash
python3 -m venv /tmp/weread-font-env
/tmp/weread-font-env/bin/python -m pip install fonttools==4.60.2
/tmp/weread-font-env/bin/python weread-beauty/prepare_ink_font.py --system
```

刷新完整版代理页面后，脚本按原字位显示设备字体，无需提取 Kindle 字体文件。[设备字体族名](https://bookfere.com/post/449.html/comment-page-1)分别为 `STSong`、`STKai`、`STHeiti`。若设备未安装某款字体或浏览器无法调用，可能显示默认字体。Kindle 本机代理需将生成的 `fonts/ink/fzys-v1.table` 一并复制到设备对应目录。对照表缺失、校验失败或浏览器不支持 MutationObserver 时不提供这三个选项。

扩展字体仅重映射微信读书特殊编码的汉字位置，其余字符保留源字体的 Unicode 映射，包括数字、标点、外文、符号和扩展汉字。若源字体缺少某个目标汉字，工具会留空该位置，由阅读页的原版字体补齐，避免显示原位置的其他汉字。用旧版工具生成的 WOFF 需从源字体重新生成并重启代理。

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
│   ├── bookmarklet-full.txt            # 完整离线版
│   ├── bookmarklet-wipe.txt            # KPW1–KPW4 模拟翻页短书签
│   ├── bookmarklet-loader.txt          # 超短局域网加载器
│   ├── install-bookmarklet.html        # 局域网一键安装辅助页
│   └── build-bookmarklets.js           # 重新构建/压缩脚本
└── tests/verify.js                     # ES5 兼容性与模拟 DOM 校验脚本
```

---

## 方案一：旧版越狱 Kindle Python 本机代理（支持本地字体与书库启停）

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

## 方案二：免越狱 Kindle 浏览器书签版（仅适用于支持脚本书签的浏览器）

无需越狱、无需安装任何插件，但受限于浏览器安全沙盒，无法强制隐藏原生地址栏或读取磁盘里的 `.ttf/.otf` 字体（可切换 Kindle 系统自带字体）。

### 安装步骤（推荐用电脑局域网辅助安装，免去手敲代码）
1. 在电脑终端进入 `weread-beauty/bookmarklet/` 目录，临时起一个静态页面服务：
   ```bash
   cd weread-beauty/bookmarklet
   python3 -m http.server 8088
   ```
2. 用 Kindle 浏览器打开 `http://<你的电脑局域网IP>:8088/install-bookmarklet.html`。
3. 保存「微信读书美化(完整版)」或「微信读书模拟翻页」链接为书签。如果浏览器只能收藏当前网页且无法编辑书签地址，请直接使用下方的 Go 代理。
4. 在 Kindle 浏览器访问 **`https://ink.weread.qq.com/`**（墨水屏版）或 `https://weread.qq.com/`，扫码登录并打开任意一本书。
5. 点击浏览器书签栏里刚才保存的书签，若浏览器支持执行脚本书签，请按上方对应页面的说明操作。

---

## 免越狱的 Docker 自部署

在与 Kindle 同一可信局域网的 NAS 或电脑上运行。微信读书看到的是这台主机的网络出口。浏览器到代理默认使用明文 HTTP，请只发布到受信任的内网地址，勿在路由器上做公网端口转发。

镜像内置设备字形表，以及由[霞鹜文楷 Regular v1.530](https://github.com/lxgw/LxgwWenKai/releases/tag/v1.530)转换的墨水屏 WOFF。字体只在选用时下载。[字体许可](https://github.com/lxgw/LxgwWenKai/blob/v1.530/OFL.txt)随字体嵌入，镜像内也有 `/licenses/WenKai-OFL.txt`。

### 导入并启动

从镜像归档所在目录执行。Intel 和 AMD 电脑或 NAS 使用 `amd64`，Apple 芯片和 64 位 ARM NAS 改为 `arm64`。将 `LAN_IP` 换成运行 Docker 的主机在局域网内的 IPv4 地址。

```sh
ARCH=amd64
LAN_IP=192.168.1.20
docker load -i "weread-beauty-20261216.2-${ARCH}.tar.gz"
docker run -d --name weread-beauty --restart unless-stopped \
  --read-only --cap-drop ALL \
  -p "${LAN_IP}:8797:8797" "weread-beauty:20261216.2-${ARCH}" \
  -publish "${LAN_IP}:8797"
```

用 Kindle 打开 `http://192.168.1.20:8797/`，将地址换成上面填写的 IP。首次使用需扫码登录。停止并移除容器可执行 `docker rm -f weread-beauty`，不会清除 Kindle 浏览器中的排版设置。

Docker 的 `-p` 决定主机发布地址。代理的 `-publish` 指定浏览器使用的同一地址，用于核对 Host、Origin 和 Referer。此模式下容器内监听 IPv4 端口 8797，接受私有 IPv4 或回环来源。Docker 可能把客户端地址转换为网桥地址，请用主机防火墙限制访问范围。更换主机端口时同时修改两处主机端口，容器端口保持 8797。`-publish` 与原生运行的 `-listen` 互斥。

从当前源码构建的代理支持 HTTP 80 和 HTTPS 443。启动参数仍须填写端口，浏览器可省略协议对应的默认端口。HTTPS 还需配置 `-cert` 和 `-key`。上面的旧镜像归档请继续使用 8797。

### 从源码构建

在仓库根目录执行以下命令，按构建主机架构生成镜像。构建时需要联网下载基础镜像、字体工具和参考字体。运行时通过代理按需获取微信读书原版字体。

```sh
docker build -f weread-beauty/Dockerfile -t weread-beauty:local .
```

启动时跳过导入，将上方 `docker run` 中的镜像名替换为 `weread-beauty:local`。

## 字体对照页

在 Go 代理或 Docker 服务地址后加 `/fonts` 即可打开，无需登录。先比较「STKai」「STKaiti」和默认字体，再看「阅读页 · 楷体」与「阅读页 · 宋体」是否不同。像素比较在浏览器内完成，仅表示这组样字的绘制结果，不能证明某个字体已安装。

有字形表时，可在页面下方按需加载原版和已配置的扩展字体。确认前十个字显示「永和春风明月山水人家」。扩展字体另有英文、数字、符号和扩展汉字样例。若刚更新服务，请重新打开阅读页以加载新脚本。

## 免越狱的局域网 Go 代理

在可信局域网内使用。代理只接受本机回环地址或指定私有 IPv4 所在子网的客户端。每台设备用自己的微信读书账号登录。Mac 需要保持联网、唤醒并运行代理。

先按上文「添加自己的墨水屏正文字体」准备字形表和可选的 WOFF。在仓库根目录用 Go 1.22 或更新版本构建。下面以 Mac 的 Wi-Fi 接口为 en0 为例。

```sh
go build -o weread-beauty/weread-proxy ./weread-beauty
./weread-beauty/weread-proxy -listen "$(ipconfig getifaddr en0):8797"
```

用 Kindle 打开终端输出的地址并保存为书签。完整版在阅读页底部提供「排版」。字号用微信读书原生「字体」调整。已有完整版的书签和本地设置继续生效。其他端口的旧书签请改为访问完整版地址，浏览器不会跨端口迁移排版设置。

- 默认只监听 `127.0.0.1:8797`。按 Ctrl+C 停止。支持 `-cert`、`-key` 同时指定证书链和私钥启用 HTTPS，证书需受设备信任并匹配监听 IP。默认 HTTP 链路明文传输登录信息，请勿用于公共网络或对外转发端口。
- 代理只转发当前浏览器的 `wr_` Cookie 给微信读书主站，登录、书架、笔记、正文不进入共享缓存。排版设置保存在浏览器对应来源的本地存储。相同 IP 上的不同端口可共用浏览器 Cookie，但排版设置按端口分开。不同读者应使用独立设备或浏览器配置文件，切换书签无法切换账号。
- JS 随构建嵌入，修改后需重新构建。启动时扫描 `-fonts` 指定的目录，默认是 `weread-beauty/jailbreak/weread-beauty/fonts/ink`。更换字体后重启代理并刷新页面。扩展字体在首次请求时从磁盘流式发送，启动时只登记文件信息。单个 WOFF 不超过 64 MiB，合计不超过 128 MiB。用 `-fonts=""` 可不加载字形表和扩展字体。
- 脚本按内容生成版本号，扩展字体按名称、大小和修改时间生成版本号，浏览器可缓存一年。仅匿名、无查询参数、带版本号且允许缓存的公开阅读器资源进入代理内存，最多 16 项、每项 2 MiB、一小时过期，重启清空。网页原版大字体只在浏览器缓存。登录页和书架不加载美化脚本。
- 当前总并发上限 48，单个 IP 同时最多 12 个请求，每 10 秒最多 120 次。超过时返回 429。终端每分钟有请求时打印累计计数，不记录账号、网址、书籍内容或 Cookie。

Kindle 本机的 Python 安装方式仍用于越狱设备。原有电脑端 Python 命令 `python3 server.py --lan --port 8795` 仍可在 `jailbreak/weread-beauty` 目录运行。多人测试请使用上面的 Go 版，避免共享 Python 服务端排版设置。

---

## 本地开发与自检

修改源码后，运行以下命令重新打包并做严格 ES5 兼容性校验：

```bash
node bookmarklet/build-bookmarklets.js
node tests/verify.js
```
