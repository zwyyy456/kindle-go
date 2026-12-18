# 微信读书全屏 F5.7

F5.7 使用 KUAL 入口 `weread-web-optimize` 和系统浏览器，全部插件文件收敛在 `extensions/weread-standalone` 单目录内，沿用原有扩展 ID。KPW5 5.19.2 是测试设备。启动器不读取序列号和固件版本，不计算浏览器库的全文件摘要，也不保存摘要缓存。

## 安装和兼容性

退出旧版本后，将安装包解压得到的 `weread-standalone` 放入 Kindle 的 `extensions/` 目录（即 `extensions/weread-standalone`）。保留 KUAL；若从旧版双目录结构升级，请删除 Kindle 根目录旧的 `weread-standalone` 及 `documents/微信读书独立版.sh`。弹出磁盘，连接 Wi-Fi，关闭普通浏览器，从 KUAL 启动。登录状态和设置与系统浏览器共用。卸载时只删除 `extensions/weread-standalone`，站点数据仍会保留。

需要有权限的 KUAL、ARM 运行环境、能由 LIPC 启动的系统 Chromium、匹配的私有管道接口及 /usr/bin/browser 中的 chroot 启动方式。只提取字面量参数，不执行启动脚本内的其他命令。不支持该启动方式时会记录具体失败阶段。

窗口控制参考 [Kindle Fullscreen Web](https://github.com/szwgh/kindle-fullscreen-web)，使用机内 KOReader 的 LuaJIT 和系统 X11 获取屏幕尺寸。若 X11 预检失败，保留系统启动脚本中的窗口位置和尺寸。只有预检通过后才替换为全屏参数。硬件动画需要 swipeMode、可识别的 WIPE 映射、LIPC 触发接口和 libopenlipclua。探测失败时不显示硬件动画选项，保留普通翻页和排版。

## 验收与日志

从 KUAL 打开「weread-web-optimize」。确认书架和正文顶部没有空白或关闭按钮，点正文中间检查「排版」和左右翻页。长按左上角约 1.2 秒，从底部选择「退出到 Kindle」。启动后 60 秒仍未就绪会请求关闭，正常阅读不限时。若网页无法退出，可短按电源键触发休眠退出。连接电脑进入 USB 存储时也会请求退出。

在 extensions/weread-standalone/fullscreen/last-run.log 和 previous-run.log 查看最近两次运行。Time 使用系统开机秒数，KUAL entry 从脚本进入时计，Opening WeRead 是提交导航前的时间。Web 使用当前文档的导航起点，以毫秒计。dnsDuration 和 connectDuration 是阶段长度，连接复用时可能为零。其余为请求、响应、DOM、load 和浏览器支持的绘制时间点。coverVisible 是首次检测到可见竖版图片的近似值，textVisible 是检测到正文容器已布局的时间，二者都不能证明墨水屏物理刷新已经结束。日志不包含书名、正文、账号或网址。

首次导航期间，控制器忽略尚未收到书架导航答复时积压的非目标文档事件，和属于其他加载任务的启动事件。只在微信读书墨水屏站点主页面接受脚本消息。首次导航被中断后最多重试一次，进入站点后跳出范围会关闭会话。

## 硬件翻页

「松手时」和「换页后」都在内存中比较四条窄区域，不保存书页。至少两处与旧页不同、连续两次取样一致时，立即请求系统 WIPE。最多等待约 1100 毫秒，系统暂停上限为 1300 毫秒。主文档切换、窗口失焦、新的显示命令或退出会打断检查。画面未确认时恢复普通刷新。

Display 记录指令接收。Turn 的 first 是第一次检测到变化时的毫秒数，-1 表示未检测到。peak 是最多同时变化的区域数，samples 是取样次数。reason 区分无变化（unchanged）、仅一处变化（single-band）、画面未稳定（unstable）、中断（interrupted）、失焦（focus-lost）、暂停失效（pause-lost）和系统拒绝动画（wipe-rejected）等情况。wipe=true 表示 WIPE 请求成功，released=true 表示已发送解除暂停指令。实际动画仍需在屏幕上确认。

## 会话和退出

KUAL 通过 lifecycle 给 /tmp/weread-fullscreen.lock 加独占锁，启动脚本持有锁至清理完成。空锁文件可以保留，进程退出后内核自动解锁。/tmp/weread-fullscreen/ 保存当前会话的系统栏记录、Pillow 标记和临时文件。书架就绪后再次从 KUAL 进入，会请求原控制器正常退出，等恢复完成后再打开书架。异常中断后的下次启动会重试未完成的界面恢复。重启会清空这些临时状态。

Browser check 记录类别、进程号和启动时钟。clear 表示可以启动。plugin 表示该浏览器加载了本插件的 pipe.so。优先让原控制器通过私有管道关闭浏览器，只对身份和启动时间仍匹配的残留插件进程发送终止信号。system 表示匹配系统浏览器的启动参数，确认在后台时请求 Kindle 应用管理器正常卸载，浏览器中未提交的输入可能丢失。前台或无法确认归属的浏览器只等待自行退出，超时后请从系统浏览器点 X 关闭，再从 KUAL 进入。插件不会清空浏览器配置。

正常退出时查看 Browser reaped、Controller exit 0 和 Launcher cleanup complete。出现发送 TERM 或 KILL 的记录说明浏览器未能及时自行退出。切换 USB 存储可能截断最后几行日志。

## 首次排版

F5.7 只预装轻量的 page.js。控制器按顺序发送脚本注册和书架导航命令，无需等到脚本注册回执才开始导航。随后立即请求调整 X11 窗口，系统浏览器同时访问站点。只有书内主文档才能请求 beauty.js，排版脚本和字形表在这个页面自己的执行上下文加载。页面同时等到 DOM 就绪和脚本到达后才安装排版。不会拦截网络请求。

日志中的 Opening WeRead 应在 Fullscreen layout confirmed 之前。Initial viewport 在站点脚本运行前记录，当时网页可能尚未设置缩放。Page viewport 记录 DOM 就绪及后续尺寸变化。KPW5 竖屏首次书架可先报 1236×1648，设置缩放后为 618×824，二者比例一致。若确认全屏后首个书架仍以明显偏矮的尺寸启动，控制器只重排一次该书架，不重新加载登录页和书页。

## 退出时恢复状态栏

浏览器关闭前，已运行的窗口助手先启用 Pillow，按记录恢复本次隐藏的系统栏，回读顶部状态栏是否可见。网页菜单退出会请求回到 Kindle 主页，USB 或休眠退出不强制切换前台。若助手无法确认状态，保留恢复记录供启动器重试。启动器重试时也会确认顶部状态栏可见，无法确认时保留记录并停止本次启动。可在回到主页后重试，必要时重启 Kindle。验收时确认 Status bar visible 和 Kindle UI restored 在 Requesting Browser.close 之前，退出后或弹出 USB 存储后主页顶部应有状态栏。
