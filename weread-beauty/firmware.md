# WeRead Beauty 的固件与阅读窗口

按[安装包选择表](README.md#1-先选适合你的方案)下载。固件 **5.16.4 及以上**首选 Chromium，**低于 5.16.4** 首选 WebKit。两个版本独立安装，启动失败时不会自动切换。

## 启动时检查什么

两端共用 [kindle-runtime.sh](core/kindle-runtime.sh) 和 [browser.awk](core/browser.awk)。启动器从系统浏览器脚本提取参数，分别判断两种运行环境是否可用。系统浏览器与独立 WebKit 窗口可以共存。

- **Chromium** 要求固件浏览器支持隐藏工具栏、LIPC 激活及私有管道。启动器根据原厂脚本确定运行账户、文件系统和可执行文件，独立检查浏览器主程序及共享库的管道符号。实际启动后还要完成管道通信。
- **WebKit** 独立检查 GTK 2、WebKitGTK、GLib 线程库、`nobody` 账户（UID 和 GID 均为 99）、KOReader LuaJIT 和 USB 退出监听命令。窗口降权后加载库并检查导航接口、屏幕和固定布局。缺少必要组件时停止，不改系统浏览器权限。
- **机型差异** 只取 `/etc/version.txt` 首行中的主板代号，保留 KPW1 引号修正、实体键方向和屏幕刷新适配。构建号不参与准入。版本文件缺失或主板未知时使用 `Generic`，仅启用能确认的功能。

Chromium 先查 `fullscreen/entry.log`，进入阅读器后查 `fullscreen/last-run.log`。WebKit 查扩展目录的 `last-run.log`。`Runtime` 行记录机型、系统浏览器和两端所需组件的初步检查结果。实际阅读仍需在设备上验证。

## 已核对的固件样本

版本取自[亚马逊 Kindle 软件更新表](https://digprjsurvey.amazon.com/csad/help/node/GKMQC26VQQMM8XSW?theme=light)，另选历史固件作交叉对照。机型代号可查[固件文件名对照](https://github.com/KindleModding/kindlemodding.github.io/blob/main/content/firmware-and-flashing/downloading-updates.md)。构建号取自镜像的 `/etc/version.txt`。

| 机型 | 固件与构建号 | 系统浏览器 | 建议使用的产品 |
| --- | --- | --- | --- |
| KPW1 | 5.6.1.1 · 268989 | Mesquite | WebKit W13，可回退 W4 |
| KPW2 | 5.12.2.2 · 379151 | Mesquite | WebKit W13 |
| KV（Voyage） | 5.13.6 · 373199 | Mesquite | WebKit W13 |
| KPW3 | 5.16.2.1.1 · 409747 | Mesquite | WebKit W13 |
| KO2 | 5.16.2.1.1 · 409745 | Mesquite | WebKit W13 |
| KPW4 | 5.16.2.1.1 · 409754 | Mesquite | WebKit W13 |
| KPW4 | 5.18.1.1.1 · 476968 | Chromium | 优先 Chromium，已有 WOFF 可用 WebKit W13 |
| KO3 | 5.15.1 · 388929 | Mesquite | WebKit W13 |
| KO3 | 5.18.2.1.1 · 482111 | Chromium | 优先 Chromium，已有 WOFF 可用 WebKit W13 |
| KPW5 | 5.18.1 · 441754 | Chromium | Chromium F5.18 |
| KPW5 | 5.19.2 · 467076 | Chromium | Chromium F5.18 |
| KPW6 | 5.18.1 · 441755 | Chromium | Chromium F5.18 |
| KPW6 | 5.18.2 · 443453 | Chromium | Chromium F5.18 |
| KPW6 | 5.19.2 · 467074 | Chromium | Chromium F5.18 |

表中构建号用于复核样本。另有四份相邻固件见下表。KPW4 和 KO3 的两份 5.18 固件保留了 GTK 与 WebKit 库，运行时能访问这些库时也可以尝试 [WebKit 独立窗口](local-proxy/README.md)。KPW1 有 W4 和 W7 离线字体测试包的实测记录。W13 和 F5.18 仍待真机验收。

## KPW5 和 KPW6 的启动差异

**在已核对的公开固件中，5.18.4 是两款机型首次缺少浏览器原生管道启动入口的版本。** 这里的原生入口指 `kindle_browser` 读取 `--remote-debugging-pipe` 并调用 `StartRemoteDebuggingPipeHandler`。两款机型在 5.18.4 和 5.19.2 中仍保留了共享库里的管道实现。

| 亚马逊固件样本 | 构建号 | 原厂启动环境 | 主程序调用管道入口 | F5.18 通道 |
| --- | --- | --- | --- | --- |
| [KPW5 5.18.3](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_11th_5.18.3.bin) | 446670 | chroot，单进程 | 有 | native |
| [KPW6 5.18.3](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_12th_5.18.3.bin) | 446669 | framework，多进程 | 有 | native |
| [KPW5 5.18.4](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_11th_5.18.4.bin) | 450746 | chroot，单进程 | 未发现 | bridge |
| [KPW6 5.18.4](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_12th_5.18.4.bin) | 450744 | framework，多进程 | 未发现 | bridge |

**如何复核**。比较固件内的 `/usr/bin/browser` 与 `/usr/bin/chromium.sqsh` 中的主程序和共享库。每款机型的原厂启动脚本在 5.18.3 和 5.18.4 间逐字节一致。同版本两款机型的主程序也逐字节一致，共享库同样如此。5.18.3 的主程序先调用 `HasSwitch` 检查管道参数，再按结果调用启动函数。5.18.4 的主程序不再导入这个函数。两版共享库都导出该函数，主程序也都包含开关字符串，单查其中一项容易误判。

**如何选通道**。[启动预检](core/kindle-runtime.sh) 只读取主程序和共享库各自开头的 256 KiB，覆盖这些 ARM 样本的动态符号字符串表。库中缺少管道入口时停止启动。主程序导入该入口时选择 `native`，否则选择随包的 `pipe.so` 桥接，并在启动后确认管道握手。版本号和主板代号都不参与通道选择。5.18.1 的两份样本及 KPW6 5.18.2 均走原生管道。

**5.19.2 的差异**。[KPW5](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_11th_5.19.2.bin) 保留原有 chroot 和桥接库。[KPW6](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_12th_5.19.2.bin) 仍使用 framework 账户，可执行文件移至 `/usr/bin/chromium/kindle_browser`。控制器先切换到该账户，再由浏览器加载同一份桥接库。两端共用阅读、字体、全屏、翻页和退出逻辑。退出时排除渲染器等子进程，避免把继承的库映射当成另一个插件会话。

**验证范围**。桌面 Chromium 验证了四种启动方式和管道组合。离线 Linux 虚拟机分别运行 KPW5 和 KPW6 的 5.19.2 原厂 Chromium，使用 ARM 测试控制器、随包桥接库、虚拟屏幕和本地双页样本。两者都验证了系统自动铺满时不额外调整、两倍尺寸时主动纠正一次、普通翻页、文楷和 Noto 切换、关闭阅读页及恢复模拟系统栏。补测 KPW5 5.18.1 的原生管道时，以上两组流程也通过了。两版 KPW5 的六张对应截图逐字节一致。详见[窗口与退出机制](standalone/fullscreen/README.md#退出时恢复状态栏)。

**KPW6 多进程复核**。上面的离线测试使用 `about:blank` 初始页，KPW6 当时使用单进程。旧环境中，用户态 `qemu-arm` 创建用户命名空间返回 `EINVAL`，原生进程在 chroot 内执行同一操作返回 `EPERM`。改用 `qemu-system-arm` 启动 ARMv7 Linux，在根文件系统上以 framework 账户运行 5.19.2 原厂浏览器，确认 `singleProcessMode: 0`，并观察到独立的 zygote 和渲染进程。正式启动参数未改动。

多进程虚拟机从 `about:blank` 经控制器进入线上书架，完成扫码登录、打开正文、全屏、原版字体和文楷下的前后翻页、返回书架、重开及菜单退出。重开后首行有偏移。直接传入书架网址也能到登录页。未传初始网址时，日志记录了读取上次页面的 LIPC 调用失败，随后浏览器以 139 退出，原因尚未完全确认。虚拟机缺少部分 Kindle 服务，KUAL 冷启动、触摸、墨水屏刷新和返回主页的视觉效果仍需真机验收。

## 本地字体核查

此前的字体核查覆盖上表中 KPW1 至 KPW4、KV、KO2、KO3 以及 KPW5 5.19.2 共十份固件。检查项包括 `/etc/version.txt`、`/etc/fonts/fonts.conf`、`/usr/bin/fc-list`、`/usr/bin/fc-cache`、`libfontconfig.so.1.4.4` 和 WebKitGTK。十份均有格式化查询和进程级字体配置支持。主配置没有列出 `/mnt/us/fonts`，但 KPW1 的 `conf.d/70-lab126-altfonts.conf` 已追加该目录。WebKitGTK 使用 Fontconfig、FreeType 和 Pango，部分库位于 `/usr/lib/webkit-gtk.sqsh` 中。KPW5 仅作为 Chromium 目标。

KPW4 476968、KO3 482111 和 KPW5 467076 的 `/etc/upstart/functions` 均把 `/mnt/us`、`/etc/fonts` 和 `/usr/share` 映射到浏览器 chroot 同名目录。`/usr/bin/chromium.sqsh` 内的 `libchromium.so` 均有 `FONTCONFIG_FILE` 和 `QueryFontconfig`。KPW6 的两份样本也包含这两项，浏览器以 framework 账户直接读取系统目录。以上是静态证据，不能代替实际字形检验。

[进程配置](core/kindle-fonts.conf)包含固件原配置并追加用户目录。[启动脚本](core/kindle-fonts.sh)用同一配置调用 `fc-list`，按族名合并字重。只有本次阅读进程和查询进程使用此配置，系统文件保持原样。Chromium 在书内排版脚本执行前提供名称，WebKit 只在本机正文的显示脚本上提供 HTML 转义后的名称。未转换的字体使用运行时映射。两端用相同的配置注册重映射文楷和预制索引。有用户字体时，两端共用用户字体索引。KUAL 转换完成后用独立配置提前建索引，源目录有变动时只对该目录执行强制刷新。只有核对过源字体、缓存内部名称和 Fontconfig 返回结果才会启用用户缓存。详见[字体管理](font-cache/README.md)。配置机制参考 [Fontconfig 文档](https://fontconfig.pages.freedesktop.org/fontconfig/fontconfig-user.html)。

KPW1 开机时复制了系统字体索引。详见[冷启动模拟和索引复现](font-cache/index/README.md)。

真机请用有明显区别的中文字体，核对「我的字体」和「已转换」样张、应用后的正文、弯引号、连续翻页和退出。复测删除字体后重启的回退，观察 KPW1 首次扫描和连续切换时的内存。设备系统可能已有自己的缓存，实际打开字体和峰值内存以真机为准。

## 旧版 Mesquite 的高度从哪里来

六份旧浏览器样本都在 `/usr/bin/mesquite` 创建网页控件时启用固定布局。读到 DPI 后，初始高度为 `int(屏幕高度 - 43.12 × DPI / 72)`。KPW1 的 897 像素只对应 1024 高、212 DPI 的情况。假设固件报告 1448 高、300 DPI，按同一公式会得到 1268。这个值是推算的初始化结果，实际阅读高度还要看后续有没有重新设置。

| 样本 | 启用固定布局 | 初始化写入高度 | 另一处写入高度 |
| --- | --- | --- | --- |
| KPW2 | 0x7445c | 0x74474 | 未发现 |
| KV | 0x74aa4 | 0x74abc | 未发现 |
| KPW3、KO2、旧 KPW4 | 0x76f74 | 0x76f8c | 0x7851c |
| 旧 KO3 | 0x75d74 | 0x75d8c | 0x7731c |

表中为各样本程序的指令地址。后四份样本还带有 `JSObjectViewport::setHeight`。检查 `/opt/var/local.sqsh` 中的 `mesquite/browser` 和 `mesquite/shared` 脚本，未找到系统浏览器在全屏时调用该接口的代码。不能据此假定外窗变高时网页会自动增加高度，也不能据此认定普通网页有权调用这个接口。

六份样本的浏览器 `config.xml` 都没有声明 `local-port-access`。本机端口是否实际受限，要看代理是否收到浏览器的书架请求。单凭配置缺项无法断定一定失败。独立 WebKit 窗口无需这项系统浏览器权限。局域网代理也能作为连接对照，但无法改变 Mesquite 的布局。

## 两种窗口的运行条件

- **WebKit**　对照 [webkit.lua](local-proxy/package/webkit.lua) 的声明，六份旧固件中都能找到所需的 35 个 GTK、GDK、GLib、WebKitGTK 和 libsoup 导出函数，且都有 UID/GID 为 99 的 nobody 账户。KO2、旧 KPW4 的 WebKit 库在 `/usr/lib/webkit-gtk.sqsh` 内，需核实运行时挂载。W13 在启动前检查动态库和 nobody 账户。KPW3 和 KO3 旧固件的 STSongMedium.ttf 内部字体名为 STBShusong，黑体为 STHeiti。其他机型的字体回退和实际字形仍需核对。
- **Chromium**　KPW4 和 KO3 的两份 5.18 固件都保留了 Mesquite 组件。实际的 `/usr/bin/browser` 启动的是 chroot 中的 `kindle_browser`。[browser.awk](core/browser.awk) 在全屏模式下均能解析出 20 个参数，浏览器具备隐藏工具栏和窗口尺寸开关，`libchromium.so` 导出了 [pipe.c](standalone/src/pipe.c) 使用的管道入口。仍需真机检查启动、排版注入、退出与系统栏恢复。F5.18 以 Cortex-A9 为共同构建目标，KPW4 和 KO3 通过 [framebuffer.lua](core/framebuffer.lua) 分别使用 Rex 和 Zelda 局部刷新接口。KPW5 保留系统 WIPE。按键映射和刷新限制见[翻页与按键](standalone/fullscreen/README.md#翻页与按键)。

## 真机验收

1. 用目标固件测试书架和正文，区分代理自检请求与真实浏览器请求。若本机访问失败，用同一网络的局域网代理对照，保留浏览器原权限。
2. 关闭排版面板，呼出正文底部工具栏。在同一方向、同一缩放下对照物理屏幕、外窗、网页视口、正文容器和「排版」按钮下沿。允许缩放时先统一坐标单位。仅隐藏地址栏不足以确认全屏。
3. 若外窗已覆盖屏幕但网页仍保留顶部栏的高度，优先验证独立 WebKit 窗口。若网页已满高而工具栏偏高，再检查阅读页自身排版。
4. 检查默认字体弯引号、扩展字体、连续翻页、退出、休眠和重新进入。KO2、KO3 还需测试左右手方向切换和实体翻页键。
