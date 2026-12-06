# Scribe 2022 5.16.2.0.1 分析记录

分析日期：2026-11-16。

## 固件与工具

来源：[Amazon 官方固件](https://s3.amazonaws.com/firmwaredownloads/update_kindle_scribe_5.16.2.0.1.bin)。下载 280780424 字节；分段下载逐段验证 Content-Range 和大小，并用同一 ETag 的 If-Match 固定对象版本。

KindleTool 识别 SP01 / FB03 Recovery V2，Bellatrix3 平台，OTA 4097500002，8 个 Scribe 设备标识。内部版本为 `System Software Version: 002-juno_16020001_barolo_bellatrix3-409750`。核对 update-payload.dat 中 rootfs.img.gz 的 MD5 后解压得到 536870912 字节 Ext 文件系统；没有进行 Amazon 签名验证。

工具为 NiLuJe/KindleTool 和 Sighery/hbctool。`analyze_firmware.py` 接受提取目录（包含 KPPMainApp.js.hbc、version.txt 和 mainapp.mo），通过 PYTHONPATH 指定 hbctool 源码，用 Python 3.14 执行。结果为 Hermes 84，2942745 字节，11745 个函数。

## 定位依据

函数 7883 modalProps 同时使用四个 `library.dialog.error.cloud_not_available.*` 本地化键。中文资源：标题“云端不可用”，正文“您必须注册 Kindle 方可查看和下载云端内容。”，按钮“注册”和“取消”。

该模块为 Metro 740（函数 7872），导出 invokeDeviceNotRegisteredDialog 函数 7875。书库模块 676（函数 6965）依赖索引 30 指向 740，存入环境槽 28。componentDidMount（7005）和 componentDidUpdate（7009）从该槽取出导出函数并调用，均不消费返回值。因此可将该导出指向现有空函数 7860（LoadConstUndefined r0; Ret r0），其 environmentSize 为 0，paramCount 为 1。

另一同名函数 6932 属于模块 674（函数 6929），属于笔记本逻辑。模块 750 的依赖索引 33、环境槽 32 指向模块 674，调用者 7993、7998 使用返回值的 catch；模块 757 的依赖索引 18、环境槽 15 也指向 674，调用者 8052 将返回值交给生成器 abrupt。该组调用及导出全部保留。

## 补丁与恢复

目标为 `/app/KPPMainApp/js/KPPMainApp.js.hbc`。

- 函数 7872 的第 20 条指令（从 0 开始）：CreateClosure 的函数引用 7875 → 7860。
- 文件偏移 1633577，两字节 `c3 1e` → `b4 1e`。
- 偏移 2942725 开始的 20 字节为 Hermes SHA-1 footer，按修改后的前文重新计算。
- 原文件 SHA-256：`0a9922adaeeb7cbc8b5d610b6fa99f16f953509d53a92431f80e27efe2c6d0e5`。
- 修改后 SHA-256：`941a5cd6aa82852b4d918e608a5d45b2078070ce0ae7c7c34da050a9e6ac3660`。

分析器重新加载补丁文件，核对函数表、所有函数指令及完整字节差异，只允许上述操作数和 footer 改变；逆向恢复后与官方原文件逐字节一致。

脚本严格校验内部 build 和全文件 SHA-256，再同目录暂存、修改、校验目标摘要及原子替换。摘要用于运行时内容验证。固件 mntroot 包装脚本末尾无条件 exit 0，故直接调用 `/bin/mount` 并检查退出码。固件中确认存在该命令、`/bin/sh` 和 `/usr/bin/sha256sum`。

## 验证与使用边界

两种 ZIP 均通过实际入口的主机测试：关闭、恢复、重复运行、错误 build/文件拒绝、可写挂载失败、写入失败/丢失、替换失败、最终只读挂载失败及 shell 语法。KUAL 按实际菜单命令执行；Scriptlet 分别在没有同伴文件时执行。使用原固件文件和独立分析出的目标文件比对，挂载等主机边界用替身。最终只读挂载失败可能发生在文件已替换后，安装说明包含处理方法。

仓库 tools/test.sh 及 git diff --check 通过。未连接 Scribe 真机，未验证设备启动器、真实挂载、重启和弹窗效果。安装包只针对书库的云端提示；独立 Scriptlet 包要求已有脚本启动能力，不声明 Véra 兼容性。
