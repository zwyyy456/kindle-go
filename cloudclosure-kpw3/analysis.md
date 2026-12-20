# KPW3 5.16.2.1 和 5.16.2.1.1 分析记录

## 5.16.2.1.1

[Amazon 官方固件](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_5.16.2.1.1.bin)
共 270,243,071 字节。FB03 目标 OTA 为 `4097470002`，整包按 8 MiB 分段计算的
ETag 与官方存储一致（`3825bc64c2b3ed97b9184787543ed580-33`）。
`rootfs.img.gz` 的 MD5 与 `update-payload.dat` 一致（`27867b02c68e62a86cb5423217816d92`）。
未验证数字签名。

提取的 `prettyversion.txt` 显示 `Kindle 5.16.2.1.1`，`version.txt` 构建为
`002-juno_16020101_muscat_wario-409747`。KPPMainApp 的 SHA-256 为
`999d9234f5557820ce13526fa7732e2bebe273a84f5a375c97f9a1936d4cafa2`，
与 5.16.2.1 原文件相同。独立分析 11,741 个函数后，确认下述位置、替换字节和恢复结果一致。
打包时复用 5.16.2.1 扩展，替换构建标识、版本标签、菜单 ID 和日志名。
每份脚本仅接受一个构建，在重新挂载前拒绝另一个构建。

## 5.16.2.1

分析日期为 2026-11-01。

从 Amazon 官方存储下载
[update_kindle_all_new_paperwhite_5.16.2.1.bin](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_5.16.2.1.bin)，
文件大小 270,311,338 字节。
[Amazon 源码公告](https://digprjsurvey.amazon.com/csad/help/node/200203720)
也列出 Paperwhite 第 7 代的 `5.16.2.1_4064640031` 构建。

[KindleTool](https://github.com/NiLuJe/KindleTool) 读取包头：`SP01` 签名封装、
`FB03` Recovery V2、平台 `Wario`、目标 OTA `4064640031`，包含 14 个 KPW3 设备变体。
读取包头不包含数字签名验证。根据包内 `update-payload.dat` 核对 `rootfs.img.gz`
的 MD5，通过后解压出 460,800,000 字节的 Ext 文件系统。

提取 `/etc/version.txt`、`/etc/prettyversion.txt`、
`/app/KPPMainApp/js/KPPMainApp.js.hbc` 和中文 `mainapp.mo`。
构建为 `031-juno_160201_muscat_wario-406464`，显示版本 `Kindle 5.16.2.1`。
KPPMainApp 使用 Hermes bytecode 84，大小 2,943,085 字节，包含 11,741 个函数。

## 弹窗定位

以下四个键唯一对应函数 `7886`（`modalProps`）：

```text
library.dialog.error.cloud_not_available.error_header
library.dialog.error.cloud_not_available.error_body
library.dialog.error.cloud_not_available.register_button
library.dialog.error.cloud_not_available.close_button
```

中文本地化确认标题为“云端不可用”，正文为“您必须注册 Kindle 方可查看和下载云端内容。”，
按钮为“注册”和“取消”。

模块 `740`（模块函数 `7875`）包含上述 `modalProps`，导出函数 `7878`
`invokeDeviceNotRegisteredDialog`。图书馆模块 `676`（函数 `6964`）的依赖项 `30`
指向模块 `740`，存入环境槽 `28`；`componentDidMount`（`7004`）和
`componentDidUpdate`（`7008`）通过该槽调用弹窗，两处均丢弃返回值。

另一个同名函数 `6931` 属于模块 `674`（模块函数 `6928`），处理笔记本注册提示。
它的调用者会使用返回 Promise 的 `.catch`，本补丁不修改该入口。

## 修改与还原

将模块函数 `7875` 的第 `20` 条指令（从零计数）中的闭包函数 ID 替换为现有空函数：

```text
CreateClosure r1, r2, 7878  →  CreateClosure r1, r2, 7863
PutById r3, r1, 1, "invokeDeviceNotRegisteredDialog"
```

空函数 `7863` 没有捕获环境，参数数为 1（隐含 this），只有
`LoadConstUndefined r0; Ret r0` 两条指令。

| 修改位置 | 文件偏移（零基） | 内容 |
| --- | ---: | --- |
| 闭包引用 | 1,634,795 | 小端 UInt16：`c6 1e` → `b7 1e` |
| Hermes SHA-1 尾部 | 2,943,065 | 重新计算前面所有字节的 SHA-1，写入 20 字节 |

原文件尾部校验通过。使用 hbctool 重新解析补丁文件，核对完整函数表与全部函数指令，
仅指定闭包操作数变化。另行逐字节确认其他差异仅为 SHA-1 尾部。
恢复原引用并重新计算尾部后，结果与官方原文件逐字节相同。

原文件与补丁文件 SHA-256 常量保存在 `patch.sh`，用于运行时内容验证。
脚本只有在构建和源文件一致时才写入，暂存文件经完整校验后再替换目标，重复执行不改写文件。
该固件的 `mntroot` 包装脚本无条件返回 0，因此使用其内部相同的 `/bin/mount`
命令直接获取挂载操作退出码。

## 本地验证

`test_patch.py` 在提取的真实固件文件上执行实际 shell 补丁，验证应用、恢复、重复执行、
权限保留、Hermes 尾部、错误构建/内容拒绝、写入及读写挂载失败时原文件不变、
恢复只读失败时不报告成功，以及 KUAL XML/JSON 动作和 shell 语法。
测试中的挂载、屏幕提示和同步由主机替身处理；没有连接 Kindle 或运行真机 UI 测试。

安装使用方法以 `README.md` 为准。
