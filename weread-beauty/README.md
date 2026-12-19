# WeRead Beauty · Kindle 微信读书美化

让 Kindle 浏览器里的微信读书网页版拥有更接近 **Kindle 原生电子书** 的阅读体验：支持字体切换、字重/行距/段间距/段首缩进/边距自定义，以及翻页动画与全屏优化。

## 1. 先选适合你的方案

越狱后，先在 Kindle 的设备信息里查看固件版本。**5.16.4 本身选 Chromium**。

| 安装包 | 阅读方式 | 推荐固件 | 字体 |
| --- | --- | --- | --- |
| [Chromium F5.18](standalone/README.md) | 系统 Chromium 直连微信读书 | 5.16.4 及以上 | 原版、系统字体、本地 TTF / OTF |
| [WebKit W13](local-proxy/README.md) | 独立全屏窗口，内置本机 Go 代理 | 低于 5.16.4 | 原版、系统字体、本地 TTF / OTF、旧版 WOFF |

固件号只用于选包。启动器还会检查系统浏览器和所需组件。若提示不兼容，请查看[固件样本与启动条件](firmware.md)。两个新包均待真机验收。

旧版 Proxy 停止单独发布。已装过的用户请看[迁移说明](local-proxy/README.md#从旧版升级)。Go 代理继续供 WebKit 和局域网部署使用。

未越狱或希望在电脑上运行代理时，可以在同一局域网的电脑或 NAS 上使用下方的 Docker 或 Go 代理。该方式支持扩展字体和网页模拟翻页，系统栏由 Kindle 控制。

---

## 2. 阅读界面怎么用

进入任意一本书的阅读页后，轻点正文中间呼出底部工具栏，点击 **「排版」** 即可自定义阅读界面（修改字体或间距后点击左上角 **「应用排版」** 保存并重新分页，阅读位置会自动恢复）：

- **字体**。打开「排版 → 字体」查看分页样张。点击一行可在正文预览，点「返回」继续调节其他项目，点「应用排版」保存。选「原版」可恢复微信读书的字体。详见[本地字体](#本地字体)。
- **字号与字重**：字号使用微信读书底部自带的「字体」调整；字重提供 **0–5 档**精细描边加粗（0 为原笔画，缓解墨水屏字体发虚）。
- **行距 / 段间距 / 边距**：行距 `1.2–2.2 倍`（默认 `1.5 倍`）、段间距 `0–3 字`（默认 `1.0 字`）、四边统一边距 `2–28 pt`（默认 `10 pt`）。
- **段首缩进**：可选「两格」或「原版」，跨页续行自动顶格。
- **翻页动画与清残影**：
  - **Chromium**：在「排版 → 翻页动画」切换 `开 / 关`；底部「导航」提供「全刷」「回书架」「退出到 Kindle」。
  - **WebKit** 使用直接翻页，长按左上角约 1.2 秒可退出到 Kindle。
  - **非越狱代理版**：在「排版 → 模拟翻页」选择关、4、6、8 或 12 步。默认关闭，网页绘制较慢时会跳帧。底部「显示」可点「全刷」。
- **随时恢复原版**：点击面板右上角 **「关闭美化」** 即可切回原版页面并保留已保存设置，点击底部「美化」重新开启。

*(注：微信读书墨水屏版采用逐字定位与网页专用字体，脚本会保留原生文字层、书架、目录与分页同步，避免错字或白屏。)*

---

### 从 KUAL 退出

在对应的 WeRead Beauty 菜单中点「退出 WeRead Beauty」。两个版本共用同一个退出入口脚本，只处理各自的阅读会话。未运行时显示 `WeRead Beauty is not running`。若退出失败，请查看对应扩展目录的 `exit.log`。退出会保留本地字体和转换缓存。

### 本地字体

1. 退出阅读窗口，用 USB 打开 Kindle，直接把静态 `.ttf` 或 `.otf` 字体文件放进根目录的 `fonts/`。目录不存在时可手动创建。保留已有字体，无需转换。
2. 弹出设备后从 KUAL 重新启动。进入书内「排版 → 字体」，通过「下一页」查看标有「我的字体」的项目。名称取自字体内部的字体族，同一族的常规、粗体等合并显示。缺失的字形由系统回退。
3. 每页最多四项。选择时只预览，未应用就关闭面板会撤销预览。删除本地字体后重启，如已保存的字体找不到，本次使用原版。恢复同名字体后可再次匹配。两端沿用各自的网页存储，WebKit 退出时清理临时配置。
4. 为限制旧机扫描开销，使用单层目录，最多 128 个非隐藏文件，列表最多显示 64 个本地字体族。目录内含子目录、符号链接或超过文件上限时跳过本地扫描。安装了字体但没有显示时，检查启动日志的 `Local fonts` 和目录结构。仅提供拉丁字形的字体不会改变中文外观。

这两个版本只把字体族名传给正文页面。TTF / OTF 留在设备上，局域网服务不会读取 Kindle 的字体目录。WebKit 仍可按需加载扩展目录下转换过的 WOFF。

两个阅读器均内置已重映射的霞鹜文楷 TTF 和[字体管理](font-cache/README.md)。退出阅读器后，在 KUAL 中点「转换本地字体」即可扫描并批量转换支持的静态 TTF。转换时一并生成字体索引，两端共用重映射 TTF 和用户字体索引。再次转换时跳过已有的 TTF。未转换时继续使用运行时映射。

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

1. 先按下方「[进阶构建与旧版 WOFF 字体](#5-进阶构建与旧版-woff-字体)」准备字形表与可选扩展字体。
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

## 5. 进阶构建与旧版 WOFF 字体

自己构建 Chromium 版或使用 Go 代理时，可按以下步骤生成设备字形对照表，或在电脑上用 Python 3.9+ 和 `fontTools` 把静态中文 TTF / OTF 转为墨水屏扩展字体。两端安装包构建都需要字形表，运行时无需 Python：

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

两个安装包复用 `core/kindle-fonts.sh`、`core/kindle-fonts.conf`、字体选择面板及字形映射。Chromium 通过私有管道控制浏览器。WebKit 使用 `local-proxy/package/webkit.lua` 创建阅读窗口，并复用局域网版的 Go 代理。两端启动入口分别为 `sh standalone/build.sh` 和 `sh local-proxy/build.sh`。

在 `weread-beauty/` 目录运行：

```bash
node bookmarklet/build-bookmarklets.js
node tests/verify.js
sh tests/kindle-fonts.sh
lua tests/screen.lua  # Lua 5.4+，模拟 X11 和 LIPC
```

桌面测试脚本：

```bash
# Go 代理单元测试（在仓库根目录运行）
go test ./weread-beauty/...

# 模拟翻页桌面 Chromium 校验（在 weread-beauty/ 目录运行）
CHROME="/path/to/chromium" sh tests/ink-wipe.sh
```
