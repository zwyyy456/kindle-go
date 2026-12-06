# Oasis 2 5.16.2.1.1 固件分析

分析日期：2026-11-08。对象为 Oasis 2（2017，第 9 代），不是 Oasis 3。

## 来源与提取

官方文件：[update_kindle_all_new_oasis_5.16.2.1.1.bin](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_oasis_5.16.2.1.1.bin)，297962209 字节。
KindleTool 识别 SP01 / FB03 Recovery V2，Zelda 平台，OTA 4097450002，设备列表为 Oasis 2 系列。
已核对 update-payload.dat 所列 rootfs.img.gz 的 MD5，解压得到 536870912 字节 Ext 文件系统；这不是对 Amazon 签名的验证。

内部版本：`System Software Version: 002-juno_16020101_cognac_zelda-409745`。
`/app/KPPMainApp/js/KPPMainApp.js.hbc` 为 Hermes 84，2943085 字节，11741 个函数。

## 定位与调用路径

使用 Sighery/hbctool 解码，并由 analyze_firmware.py 定位同时引用四个 `library.dialog.error.cloud_not_available.*` 文案键的函数 7886。
固件中文资源为标题“云端不可用”、正文“您必须注册 Kindle 方可查看和下载云端内容。”、按钮“注册”和“取消”。
函数 7875 是 Metro 模块 740，导出弹窗函数 7878。书库模块 676（函数 6964）的依赖索引 30 指向模块 740，并存入环境槽 28；componentDidMount（7004）和 componentDidUpdate（7008）从该槽调用弹窗，返回值随后被覆盖，没有 Promise 消费。

另一个同名导出属于模块 674（函数 6928），实际弹窗函数 6931。模块 750 的依赖索引 33 / 环境槽 32 对应此模块，调用者 7996、8001 对返回值调用 catch；模块 757 的依赖索引 18 / 环境槽 15 同样对应 674，调用者 8055 将返回值传给生成器的 abrupt。保留这一整组笔记本逻辑。

修改函数 7875 第 20 条指令（从 0 开始）的 CreateClosure 函数引用：7878 → 7863。函数 7863 是已有的无环境、无显式参数空函数，只有 `LoadConstUndefined r0; Ret r0`。

- 文件偏移 1634795，两字节 `c6 1e` → `b7 1e`。
- 尾部偏移 2943065，重算前面全部字节的 SHA-1，替换 20 字节 Hermes footer。
- 原文件 SHA-256：`999d9234f5557820ce13526fa7732e2bebe273a84f5a375c97f9a1936d4cafa2`。
- 修改后 SHA-256：`5c094f10420b7d4047a99f8968b649c5d0a8c54f524a304971012c8354e0c0f5`。

这些摘要用于运行时校验实际系统文件。分析器重载修改后的 HBC，比较完整函数表与所有函数，确认仅指定指令改变；字节差异只允许上述操作数和 footer，反向恢复后与原始文件逐字节一致。

## 安装行为与验证

KUAL 和独立 Scriptlet 共用 patch.sh；后者将核心完整嵌入两个脚本。启动器必须已经存在并以 root 运行。本包不把旧固件 Scriptlet 运行能力等同于 Véra 兼容性。

先校验内部 build 和全文件 SHA-256，再在同目录暂存、修改、核对完整目标摘要，最后原子替换。恢复按相反方向写入并校验完整原文件摘要。固件 mntroot 包装脚本末尾无条件 exit 0，故直接调用固件已有的 `/bin/mount` 并检查退出码。固件也包含 `/bin/sh` 和 `/usr/bin/sha256sum`。

主机测试使用最终 ZIP 的实际入口与固件原始文件，覆盖关闭、恢复、重复运行、错误 build/文件拒绝、挂载/写入/替换失败、丢失写入检测和最终只读挂载失败。挂载等主机边界用替身，不修改主机根目录。独立 Scriptlet 在没有同伴文件时分别运行；KUAL 按实际菜单命令执行。最终只读挂载失败可能发生在系统文件已替换之后，须按安装说明处理。

没有连接 Oasis 2；未验证真实启动器菜单、设备挂载、重启及屏幕弹窗效果。
