# 微信读书独立版 0.1.0 · Paperwhite 真机测试包

主要适配越狱的 KPW5 和 KPW5 签名版（1236 × 1648），同时识别 KPW6（1264 × 1680）。仅支持竖屏、8 位灰阶或 32 位 framebuffer 和多点触控设备。已在电脑上验证排版、翻页方向和刷新指令。尚未在 Kindle 上验证随包的 ARM 浏览器、触控、内存占用和实际显示效果。

## 安装与使用

1. 把 ZIP 内的 `weread-standalone/`、`documents/`、`extensions/` 合并复制到 Kindle 磁盘根目录，保留原有文件。解压后的程序约占 164 MiB，另需留出浏览器数据空间。无需安装 Python、Go、KOReader 或额外代理。
2. 安全弹出，连接 Wi-Fi。从书库运行「微信读书独立版」。需要 Scriptlet 支持或使用 KUAL 菜单中的同名入口。首次启动请等候浏览器加载。它会直接打开微信读书墨水屏书架，未登录时由微信读书提供扫码页。
3. 打开书籍，使用底部「排版」调节字体、字重、行距、段间距、两格缩进和边距。字号沿用官方「字体」。点「应用排版」保存并重新分页。随包包含设备字体的字形对照表，实际字形取决于 Kindle 上可用的字体。
4. 点页面左侧或右侧翻页。默认启用 12 步硬件滑动，可在「排版 → 显示」中关闭。「全刷」执行一次无动画的 GC16 刷新。页面没有浏览器地址栏。当前以官方墨水屏页面为目标，未提供软键盘。
5. 点「退出阅读」或登录页、书架右上方的「退出」。页面无响应时，按住屏幕左上角约两秒再松手。若设备无响应，长按电源键重启。

程序在前台独占触摸屏，启动脚本会暂停正在运行的 awesome 窗口管理器，退出时恢复。先退出其他全屏阅读器。不会安装开机服务或修改系统分区。首次测试请先确认退出和恢复主页，再登录。

## 排查与卸载

- 启动失败可查看 Kindle 上的 `/tmp/weread-standalone.log`，重启后日志会清除。型号或屏幕布局不符合条件时，程序拒绝写入屏幕。如果异常断电留下启动锁，重启即可重试。
- 浏览器配置、登录状态和排版设置由专用 Chromium 配置目录 `/var/local/weread-standalone/` 管理，与系统浏览器、代理版和旧版 `settings.json` 相互独立。翻页开关保存在当前站点的 `wb_paperwhite_swipe_v1` 中。请在微信读书内退出账号后再卸载。
- 退出程序后移除 `documents/微信读书独立版.sh`、`extensions/weread-standalone/` 和 `weread-standalone/`。USB 磁盘不包含内部配置目录。如需彻底重置，确认程序停止后在 Kindle 本机单独移除上述专用配置目录，登录状态和本地偏好会一并清除。

## 运行原理和限制

安装包使用 [KOBrowser 0.1.0](https://github.com/avoloshko/KOBrowser/releases/tag/v0.1.0) 的 ARM Chromium 及配套库，通过 headless Ozone 直接访问微信读书 HTTPS。沿用该构建的 `--no-sandbox` 启动条件，C 程序在启动浏览器前切换到 UID 65534，清空附加组并禁止提权。浏览器仍缺少 Chromium 的进程沙箱隔离。只用于微信读书，勿用于通用网页浏览。控制通道为子进程管道，content_shell 自带的调试 HTTP 接口仅绑定回环地址。页面不接收文件系统或命令行接口。

程序只对微信读书墨水屏主页面加载阅读脚本。网页变动后，C 程序从浏览器取得无地址栏的 PNG 画面，解码到内存，再将灰阶数据交给屏幕驱动。画面不落盘。翻页手势和正文层替换同时出现才提交滑动刷新。参照 [KOReader 的 Kindle MTK 刷新逻辑](https://github.com/koreader/koreader-base/blob/master/ffi/framebuffer_mxcfb.lua#L686-L698) 和 [驱动 ABI](https://github.com/koreader/koreader-base/blob/master/ffi/mxcfb_kindle_h.lua#L159-L209)，刷新完成后才提交下一帧。跨章整页跳转走普通加载。网页绘制和 PNG 编解码会增加延迟，实际速度需要真机测量。

## 从仓库构建

在 `weread-beauty/standalone` 执行 `sh build.sh`。构建机需 Node.js、Zig 0.14.1、curl、shasum、zip 和 unzip。构建脚本校验下载文件的 SHA-256，输出 `weread-beauty/dist/WeRead-Paperwhite-0.1.0.zip`。如已有项目 README 中的 `fzys-v1.table`，构建时验证后嵌入。缺少该表时保留原版字体和其余排版功能。

构建后在该目录运行 `CACHE="$PWD/../dist/pw-build" CHROME="/path/to/chromium" sh tests/flow.sh` 进行桌面验证。测试用临时浏览器目录和模拟书页，检查机型、驱动请求布局、真实触摸事件的浏览器派发、双向翻页、全刷和动画开关。真机需另测启动、扫码、翻页速度、跨章、设置保存、退出恢复及再次启动。

C 程序使用 [cJSON](https://github.com/DaveGamble/cJSON) 解析浏览器消息、[LodePNG](https://github.com/lvandeve/lodepng) 解码画面。第三方许可随包保留在 `engine/licenses/`。
