# Kindle 微信读书网页版美化（Kindle WeRead Beauty）

让 Kindle 浏览器里的微信读书网页版拥有更接近 **Kindle 原生电子书** 的阅读体验：支持字体切换、字重/行距/段间距/段首缩进/边距自定义，以及翻页动画与全屏优化。

> **为什么没有“书签脚本版”？** Kindle 自带浏览器只能收藏真实网址，不支持从书签执行 `javascript:` 脚本。因此面向 Kindle 真机，本项目提供 **越狱独立版** 与 **非越狱代理版（Docker / Go）** 两大类方案。

---

## 1. 先选适合你的方案

| 对比维度 | [越狱独立版（F5.7）](standalone/README.md) | 非越狱代理版（[Docker](#3-非越狱docker-自部署nas--电脑) / [Go 代理](#4-非越狱本机-go-代理)） |
| --- | --- | --- |
| **是否需要越狱** | 需要（KUAL + KOReader 运行库） | **不需要** |
| **是否依赖电脑 / NAS** | **不需要**，Kindle 联网独立运行 | 需要同一局域网下的电脑或 NAS 运行代理 |
| **适用机型** | **5.16.4+ 新版浏览器机型**（主力实测 KPW5 5.19.2） | **通吃 KPW1 到最新款 Kindle** |
| **真全屏（隐藏状态栏/地址栏）** | **支持**（退出/休眠/插 USB 自动恢复） | **不支持**（受限于未越狱系统权限） |
| **翻页动画** | **硬件级原生翻页动画**（KPW5 MTK 已实测） | **网页模拟翻页动画**（4 / 6 / 8 步分段揭页） |
| **自定义字体** | Kindle 设备自带 **宋 / 楷 / 黑体** | 设备宋 / 楷 / 黑 **+ 霞鹜文楷等任意第三方扩展字体** |
| **排版自定义** | 字重 / 行距 / 段间距 / 段首缩进 / 四边边距 | 字重 / 行距 / 段间距 / 段首缩进 / 四边边距 |
| **官方书架 / 笔记 / 进度同步** | **完全保留** | **完全保留** |

- **已越狱的新款 Kindle（5.16.4+，如 KPW5）**：优先用 **[越狱独立版（F5.7）](standalone/README.md)**（单目录放进 `extensions/`，真全屏 + 原生硬件翻页动画）。
- **已越狱的老款 Kindle（KPW2–KPW4 等 5.15 及以下）或想在越狱机本机挂第三方字体**：可使用 **[越狱本机 Go 代理版](local-proxy/README.md)**（单目录放进 `extensions/`，不依赖电脑，支持扩展字体与网页模拟翻页）。
- **未越狱 Kindle（含 KPW1）**：使用下方的 **Docker** 或 **本机 Go 代理**。

---

## 2. 阅读界面怎么用

进入任意一本书的阅读页后，轻点正文中间呼出底部工具栏，点击 **「排版」** 即可自定义阅读界面（修改字体或间距后点击左上角 **「应用排版」** 保存并重新分页，阅读位置会自动恢复）：

- **字体**：在原版字体、Kindle 设备字体（`宋体 / 楷体 / 黑体`）以及代理版提供的扩展字体之间切换，正文即时预览；选「原版」可只还原字体。
- **字号与字重**：字号使用微信读书底部自带的「字体」调整；字重提供 **0–5 档**精细描边加粗（0 为原笔画，缓解墨水屏字体发虚）。
- **行距 / 段间距 / 边距**：行距 `1.2–2.2 倍`（默认 `1.5 倍`）、段间距 `0–3 字`（默认 `1.0 字`）、四边统一边距 `2–28 pt`（默认 `10 pt`）。
- **段首缩进**：可选「两格」或「原版」，跨页续行自动顶格。
- **翻页动画与清残影**：
  - **越狱独立版（KPW5）**：在「排版 → 翻页动画」切换 `开 / 关`；底部「导航」提供「全刷」「回书架」「退出到 Kindle」。
  - **非越狱代理版**：在「排版 → 模拟翻页」选择步数（默认关；建议 KPW1 从 4 步试起，KPW2 试 4/6 步，KPW3–4 试 6/8 步；慢加载或旧页含图片时自动跳过），底部「显示」可点「全刷」。
- **随时恢复原版**：点击面板右上角 **「关闭美化」** 即可切回原版页面并保留已保存设置，点击底部「美化」重新开启。

*(注：微信读书墨水屏版采用逐字定位与网页专用字体，脚本会保留原生文字层、书架、目录与分页同步，避免错字或白屏。)*

---

## 3. 非越狱：Docker 自部署（NAS / 电脑）

适合未越狱 Kindle 或老款 KPW1–KPW4，在同一局域网的 NAS 或电脑上运行（默认明文 HTTP，仅限可信内网使用，切勿在路由器做公网端口转发）。

镜像已内置设备字形表以及由 [霞鹜文楷 Regular v1.530](https://github.com/lxgw/LxgwWenKai/releases/tag/v1.530) 转换的墨水屏扩展字体（仅选用时按需下载，许可文件位于镜像 `/licenses/WenKai-OFL.txt`）。

### 使用预构建镜像启动

在镜像归档目录执行：Intel / AMD 主机使用 `ARCH=amd64`，Apple 芯片或 64 位 ARM NAS 使用 `ARCH=arm64`，将 `LAN_IP` 换成运行 Docker 的主机局域网 IPv4 地址：

```sh
ARCH=amd64
LAN_IP=192.168.1.20
docker load -i "weread-beauty-20261216.2-${ARCH}.tar.gz"
docker run -d --name weread-beauty --restart unless-stopped \
  --read-only --cap-drop ALL \
  -p "${LAN_IP}:8797:8797" "weread-beauty:20261216.2-${ARCH}" \
  -publish "${LAN_IP}:8797"
```

启动后，用 Kindle 浏览器打开 `http://192.168.1.20:8797/`（换成上面填写的 IP），微信扫码登录并收藏为书签即可。停止并移除容器执行 `docker rm -f weread-beauty`，不会清除 Kindle 浏览器中的排版设置。

### 从源码自行构建镜像

在仓库根目录执行（构建时需联网）：

```sh
docker build -f weread-beauty/Dockerfile -t weread-beauty:local .
```

然后把上面 `docker run` 中的镜像名改为 `weread-beauty:local` 即可。

<details>
<summary>Docker 端口与网络参数说明</summary>

- `-p` 决定主机发布地址，`-publish` 指定浏览器访问的同一地址，用于校验 Host、Origin 和 Referer；容器内固定监听 IPv4 端口 `8797`，`-publish` 与原生 `-listen` 互斥。
- 更换主机端口时需同时修改 `-p` 和 `-publish` 的主机端口，容器端口保持 `8797`。
- 从当前源码构建的代理也支持 HTTP 80 / HTTPS 443（HTTPS 需同时配置 `-cert` 与 `-key`）；旧版归档镜像请继续使用 `8797`。请配合主机防火墙限制仅内网访问。

</details>

---

## 4. 非越狱：本机 Go 代理

适合手头有电脑（Mac / Linux / Windows，已安装 Go 1.22+）但不使用 Docker 的用户。

1. 先按下方「[添加自定义墨水屏字体](#5-进阶添加自定义墨水屏字体)」准备字形表与可选扩展字体。
2. 在仓库根目录构建并启动（以 Mac 的 Wi-Fi 接口 `en0` 为例）：
   ```sh
   go build -o weread-beauty/weread-proxy ./weread-beauty
   ./weread-beauty/weread-proxy -listen "$(ipconfig getifaddr en0):8797"
   ```
3. 用 Kindle 浏览器打开终端输出的地址，扫码登录并保存为书签即可。按 `Ctrl+C` 停止。

> 在代理地址后加 `/fonts` 可打开**字体对照页**（无需登录），用来核对设备字体与扩展字体在当前 Kindle 浏览器中的实际渲染效果。

<details>
<summary>Go 代理安全与缓存机制细节</summary>

- 默认仅监听 `127.0.0.1:8797`，只接受本机回环或 `-listen` 所在私有 IPv4 子网客户端；支持 `-cert` / `-key` 启用 HTTPS，默认明文 HTTP 请勿用于公共网络。
- 仅透传当前浏览器的 `wr_` Cookie 给微信读书主站；登录、书架、笔记、正文不进入共享缓存。不同读者请使用独立设备或浏览器配置。
- JS 随构建嵌入，修改后需重新 `go build`；启动时扫描 `-fonts` 目录（默认 `weread-beauty/fonts/ink`，传 `-fonts=""` 可禁用），单 WOFF ≤ 64 MiB、总计 ≤ 128 MiB，按需流式发送。
- 公开带版本号资源最多缓存 16 项（每项 ≤ 2 MiB、1 小时过期）；总并发上限 48，单 IP 并发 12、每 10 秒 120 次请求，终端日志不记录账号、网址、书籍内容或 Cookie。

</details>

---

## 5. 进阶：添加自定义墨水屏字体

自己构建越狱独立版或使用 Go 代理时，可按以下步骤生成设备字形对照表，或把静态中文 TTF / OTF 转为墨水屏扩展字体（仅准备阶段需要 Python 3.9+ 和 `fontTools`，运行时无需 Python）：

```bash
# 1. 生成设备字体（STSong / STKai / STHeiti）所需的字形对照表
python3 -m venv /tmp/weread-font-env
/tmp/weread-font-env/bin/python -m pip install fonttools==4.60.2
/tmp/weread-font-env/bin/python weread-beauty/prepare_ink_font.py --system

# 2. （可选，仅 Go 代理支持）将自己的静态中文 TTF / OTF 转为扩展字体 WOFF
/tmp/weread-font-env/bin/python weread-beauty/prepare_ink_font.py "/path/to/font.ttf" "我的楷体"
```

生成的 `weread-beauty/fonts/ink/我的楷体.woff` 在重启 Go 代理并刷新书页后会出现在字体列表中（扩展字体仅重映射微信读书特殊编码的汉字位置，缺字自动由原版字体补齐；可用 `--reference` 指定本地参考字体、`--license-file` 嵌入字体许可）。

---

## 6. 本地开发与自检

在 `weread-beauty/` 目录运行：

```bash
node bookmarklet/build-bookmarklets.js
node tests/verify.js
```

桌面测试脚本：

```bash
# Go 代理单元测试（在仓库根目录运行）
go test ./weread-beauty/...

# 模拟翻页桌面 Chromium 校验（在 weread-beauty/ 目录运行）
CHROME="/path/to/chromium" sh tests/ink-wipe.sh
```
