# 微信读书全屏 F5.18

F5.18 使用 KUAL 入口 `WeRead Beauty · Chromium` 和系统浏览器，阅读器安装在 `extensions/weread-standalone` 单目录内，沿用原有扩展 ID。已核对 KPW5 和 KPW6 的 5.19.2 固件，新包待真机验收。两个安装包共用[运行环境检查](../../core/kindle-runtime.sh)。可读取 `/etc/version.txt` 时用主板标识选择硬件适配，不读取序列号。三个 ARM 组件采用 Cortex-A9 指令集，以兼容缺少硬件整数除法的 KPW4。

## 安装和兼容性

退出旧版本后，将安装包解压得到的 `weread-standalone` 放入 Kindle 的 `extensions/` 目录（即 `extensions/weread-standalone`）。保留 KUAL；若从旧版双目录结构升级，请删除 Kindle 根目录旧的 `weread-standalone` 及 `documents/微信读书独立版.sh`。弹出磁盘，连接 Wi-Fi，关闭普通浏览器，从 KUAL 启动。登录状态和设置与系统浏览器共用。卸载时只删除 `extensions/weread-standalone`，站点数据仍会保留。

需要有权限的 KUAL、ARM 运行环境、能由 LIPC 启动的系统 Chromium、匹配的私有管道接口。只提取字面量参数，不执行启动脚本内的其他命令。预检在处理已有浏览器会话前完成，结果写入 `entry.log`。后续启动阶段写入 `last-run.log`。

查看日志时，分别检查启动环境 `mode` 和控制通道 `pipe`。同一启动环境可以使用不同通道。

| 日志 | 含义 |
| --- | --- |
| `mode=chroot` | 使用系统浏览器的 chroot 环境，见 KPW5 |
| `mode=framework` | 浏览器切换到系统的 framework 账户，保留原厂多进程参数，见 KPW6 |
| `pipe=native` | 浏览器主程序能自行启动管道，跳过桥接库 |
| `pipe=bridge` | 在浏览器主进程加载随包的 `pipe.so`，日志应出现 `Browser companion loaded` |

在 5.19.2 上，KPW5 应显示 `mode=chroot pipe=bridge`，KPW6 应显示 `mode=framework pipe=bridge`。两者都应出现 `System browser pipe connected`。若启动后仍停在主页，请检查 `entry.log` 的预检结果和 `last-run.log` 的最后一个完成阶段。

窗口控制参考 [Kindle Fullscreen Web](https://github.com/szwgh/kindle-fullscreen-web)，使用机内 KOReader 的 LuaJIT 和系统 X11 获取屏幕尺寸。若 X11 预检失败，保留系统启动脚本中的窗口位置和尺寸。只有预检通过后才替换为全屏参数。动画需要 LIPC 限时暂停接口和 libopenlipclua。探测失败时不显示动画选项，保留普通翻页和排版。

隐藏系统栏后先等 Awesome 布局。窗口已铺满时直接确认全屏。若系统栏已隐藏，且连续 10 次检查都发现同一个前台浏览器窗口的位置或尺寸与屏幕不符，助手才请求一次调整，日志中会出现 `Request fullscreen resize`。助手会重新读取窗口边界，只有左上角位于原点、宽高与 X11 根窗口相同且没有可见系统栏时，才报告 `Fullscreen layout confirmed`。调整被拒绝时保留普通阅读。

## 本地字体

已包含霞鹜文楷。在 KUAL 点「转换本地字体」即可扫描并批量转换，生成的重映射 TTF 与 WebKit 共用。详见扩展目录中的 font-manager.md。

把自己的静态 TTF 或 OTF 放进 Kindle 根目录的 `fonts/`，重新从 KUAL 启动。请使用单层目录，最多 128 个非隐藏文件，不含链接。启动器检查浏览器能否访问相同的目录和系统字体配置。日志中的 `Local fonts` 只记录数量或跳过原因。进入「排版 → 字体」查看「我的字体」，点选后可预览，点「应用排版」保存。每页四项，最多展示 64 个本地字体族。

## 验收与日志

从 KUAL 打开「WeRead Beauty · Chromium → 启动全屏阅读」。确认书架和正文顶部没有空白或关闭按钮，点正文中间检查「排版」和左右翻页。长按左上角约 1.2 秒，从底部选择「退出到 Kindle」。启动后 60 秒仍未就绪会请求关闭，正常阅读不限时。若网页无法退出，可短按电源键触发休眠退出。连接电脑进入 USB 存储时也会请求退出。

在 extensions/weread-standalone/fullscreen/last-run.log 和 previous-run.log 查看最近两次运行。Time 使用系统开机秒数，KUAL entry 从脚本进入时计，Opening WeRead 是提交导航前的时间。Web 使用当前文档的导航起点，以毫秒计。dnsDuration 和 connectDuration 是阶段长度，连接复用时可能为零。其余为请求、响应、DOM、load 和浏览器支持的绘制时间点。coverVisible 是首次检测到可见竖版图片的近似值，textVisible 是检测到正文容器已布局的时间，二者都不能证明墨水屏物理刷新已经结束。日志不包含书名、正文、账号或网址。

首次导航期间，控制器忽略尚未收到书架导航答复时积压的非目标文档事件，和属于其他加载任务的启动事件。只在微信读书墨水屏站点主页面接受脚本消息。首次导航被中断后最多重试一次，进入站点后跳出范围会关闭会话。

## 翻页与按键

运行日志中的 animation 表示启动时选中的刷新方式。

- WIPE 用于报告 swipeMode 且 WIPE 映射通过检查的设备，包括符合条件的 KPW5 和 KPW6。
- rex（KPW4）和 zelda（KO3）使用 KOReader 的 linux_fb_h.lua、mxcfb_kindle_h.lua 和相应的分区刷新接口。只在竖屏、8 位灰度且缓冲区几何与 X11 一致时启用。两者共用 12 段刷新，间隔 10 毫秒。助手只采样，不覆写像素。Framebuffer 日志的 reason=complete 说明请求已全部提交。
- off 表示未启用动画接口。KO3 在正文页面仍监听 PageUp（下一页）和 PageDown（上一页）。启用动画时按键先采样再触发网页按钮，触摸时机设置只影响触摸。请在两种握持方向下检查按键传递、方向和单次翻页。



「松手时」和「换页后」都在内存中比较四条窄区域，不保存书页。至少两处与旧页不同、连续两次取样一致时，请求系统 WIPE 或分区刷新。最多等待约 1100 毫秒，系统暂停上限为 1300 毫秒。主文档切换、窗口失焦、新的显示命令或退出会打断检查。画面未确认时恢复普通刷新。

Display 记录指令接收。Turn 的 first 是第一次检测到变化时的毫秒数，-1 表示未检测到。peak 是最多同时变化的区域数，samples 是取样次数。reason 区分无变化（unchanged）、仅一处变化（single-band）、画面未稳定（unstable）、中断（interrupted）、失焦（focus-lost）、暂停失效（pause-lost）和系统拒绝动画（wipe-rejected）等情况。wipe=true 表示 WIPE 请求成功，released=true 表示已发送解除暂停指令。实际动画仍需在屏幕上确认。

## 会话和退出

KUAL 通过 lifecycle 给 /tmp/weread-fullscreen.lock 加独占锁，启动脚本持有锁至清理完成。空锁文件可以保留，进程退出后内核自动解锁。/tmp/weread-fullscreen/ 保存当前会话的系统栏记录、Pillow 标记和临时文件。书架就绪后再次从 KUAL 进入，会请求原控制器正常退出，等恢复完成后再打开书架。异常中断后的下次启动会重试未完成的界面恢复。重启会清空这些临时状态。

KUAL 的「退出 WeRead Beauty」在启动期间也可请求退出。它会等待原启动器释放会话锁，核对插件残留进程的可执行文件、会话归属和进程启动时间，再复用启动器的状态栏恢复步骤。退出入口不执行启动时的系统浏览器卸载逻辑。恢复失败时保留状态记录，供下一次退出或启动重试。结果写在扩展根目录的 `exit.log`。

Browser check 记录类别、进程号和启动时钟。clear 表示可以启动。plugin 表示浏览器加载了本插件的 pipe.so，或带有原生管道参数且父进程是本插件控制器。渲染子进程不参与会话判断。优先让原控制器通过私有管道关闭浏览器，只对身份和启动时间仍匹配的残留插件进程发送终止信号。system 表示匹配系统浏览器的启动参数，确认在后台时请求 Kindle 应用管理器正常卸载，浏览器中未提交的输入可能丢失。前台或无法确认归属的浏览器只等待自行退出，超时后请从系统浏览器点 X 关闭，再从 KUAL 进入。插件不会清空浏览器配置。

正常退出时查看 Browser reaped、Controller exit 0 和 Launcher cleanup complete。出现发送 TERM 或 KILL 的记录说明浏览器未能及时自行退出。切换 USB 存储可能截断最后几行日志。

## 首次排版

F5.18 只预装轻量的 page.js。控制器按顺序发送脚本注册和书架导航命令，无需等到脚本注册回执才开始导航。随后立即请求调整 X11 窗口，系统浏览器同时访问站点。只有书内主文档才能请求 beauty.js，排版脚本和字形表在这个页面自己的执行上下文加载。页面同时等到 DOM 就绪和脚本到达后才安装排版。不会拦截网络请求。

日志中的 Opening WeRead 应在 Fullscreen layout confirmed 之前。Initial viewport 在站点脚本运行前记录，当时网页可能尚未设置缩放。Page viewport 记录 DOM 就绪及后续尺寸变化。KPW5 竖屏首次书架可先报 1236×1648，设置缩放后为 618×824，二者比例一致。若确认全屏后首个书架仍以明显偏矮的尺寸启动，控制器只重排一次该书架，不重新加载登录页和书页。

## 退出时恢复状态栏

浏览器关闭前，已运行的窗口助手先启用 Pillow，按记录批量恢复本次隐藏的系统栏，回读顶部状态栏是否可见。网页菜单退出会请求回到 Kindle 主页，USB 或休眠退出不强制切换前台。若助手无法确认状态，保留恢复记录供启动器重试。启动器重试时也会确认顶部状态栏可见，无法确认时保留记录并停止本次启动。可在回到主页后重试，必要时重启 Kindle。

正常退出时，日志中应先出现 `Kindle UI restored`，再出现 `Requesting Target.closeTarget`。控制器通过本次启动的私有管道关闭已接管的阅读页。约 750 毫秒后如果浏览器仍在运行，再尝试 `Browser.close`。管道可用但尚未接入页面时直接尝试后者。两步共用原有的退出等待时间，约 1.5 秒后仍未结束才向本次启动的子进程发送 TERM，约 3 秒后仍未退出才发送 KILL。日志中 `Browser exit 0` 表示浏览器正常退出，`Session closed` 只表示控制器完成了清理。退出后或弹出 USB 存储后主页顶部应有状态栏。

从菜单返回主页时，若设备支持限时暂停且前台仍是本次浏览器，助手会在恢复系统栏前暂停刷新。发出主页请求后，最多用 16 次间隔 20 毫秒的检查等待焦点离开浏览器、底栏位置和尺寸连续三次一致。结束或报错时尝试解除本次暂停，固件的 1300 毫秒上限仍然有效。USB、休眠和普通恢复跳过这段等待。

日志中的 `Home transition held=true` 表示拿到了暂停，`restored=true` 表示系统栏恢复和主页请求成功。检查真机时分别从书架和正文退出，观察主页与图书馆按钮是否出现二次移动。日志无法确认屏幕上的闪动是否消失。
