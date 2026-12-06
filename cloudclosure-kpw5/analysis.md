# KPW5 固件分析记录

初次分析日期：2026-10-05；2026-10-23 补充 5.18.1。
固件直接从 Amazon 官方 `firmwaredownloads` S3 存储下载：

| 版本 | 官方固件 | 字节数 | 目标 OTA |
| --- | --- | ---: | ---: |
| 5.16.8 | [下载](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_11th_5.16.8.bin) | 343303251 | 4212850015 |
| 5.18.1 | [下载](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_11th_5.18.1.bin) | 363094939 | 4417540025 |
| 5.18.2 | [下载](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_11th_5.18.2.bin) | 363103896 | 4434540025 |
| 5.18.6 | [下载](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_11th_5.18.6.bin) | 363129409 | 4586180041 |
| 5.19.2 | [下载](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_11th_5.19.2.bin) | 361949776 | 4670760040 |

KindleTool 读取包头确认五份文件均为 `SP01` 签名封装中的 `FB03` Recovery V2 包，
平台为 Bellatrix，支持设备列表包含 KPW5 普通版及其多个变体。它们同时包含
Signature Edition 的设备标识；下载文件不是仅面向 Signature Edition 的包。
包头信息读取不等同于验证 Amazon 的签名。

使用 [KindleTool](https://github.com/NiLuJe/KindleTool) 解出归档，根据固件现有
`update-payload.dat` 核对 `rootfs.img.gz` 的 MD5，再解出 Ext 文件系统中的
`/etc/version.txt`、`/etc/prettyversion.txt` 和
`/app/KPPMainApp/js/KPPMainApp.js.hbc`。五份 rootfs 校验均通过。

## 具体构建与修改

所有版本的 KPPMainApp 均使用 Hermes bytecode 84。
使用 [hbctool](https://github.com/Sighery/hbctool) 解码后，以以下本地化键确认
图书馆弹窗，而不是仅按同名函数定位：

```text
library.dialog.error.cloud_not_available.error_header
library.dialog.error.cloud_not_available.error_body
library.dialog.error.cloud_not_available.register_button
library.dialog.error.cloud_not_available.close_button
```

5.16.8 的中文本地化将标题和正文分别翻译为“云端不可用”和
“您必须注册 Kindle 方可查看和下载云端内容。”

每个版本只修改包含这些 `modalProps` 的模块：将导出的
`invokeDeviceNotRegisteredDialog` 闭包引用换成固件现有的、无捕获环境、只执行
`LoadConstUndefined r0; Ret r0` 的空函数。函数表、指令宽度和其他导出均不变。
下表中的偏移从文件开始计数，均为零基；闭包函数 ID 为小端 UInt16。

| 版本 | `/etc/version.txt` 构建标识 | 模块函数 ID | 弹窗函数 → 空函数 | 引用偏移 | 原字节 → 新字节 | SHA-1 尾部偏移 |
| --- | --- | ---: | --- | ---: | --- | ---: |
| 5.16.8 | `015-juno_1608_malbec_bellatrix-421285` | 7912 | 7915 → 7900 | 1915857 | `eb 1e` → `dc 1e` | 4032687 |
| 5.18.1 | `025-juno_1801_malbec_bellatrix-441754` | 8664 | 8665 → 8643 | 2199933 | `d9 21` → `c3 21` | 4741250 |
| 5.18.2 | `025-juno_1802_malbec_bellatrix-443454` | 8911 | 8912 → 8890 | 2274307 | `d0 22` → `ba 22` | 4964469 |
| 5.18.6 | `041-juno_1806_malbec_bellatrix-458618` | 12052 | 12053 → 12026 | 3377015 | `15 2f` → `fa 2e` | 7591924 |
| 5.19.2 | `040-juno_1902_malbec_bellatrix-467076` | 13089 | 13090 → 13063 | 3744804 | `22 33` → `07 33` | 8693393 |

Hermes 文件尾部按其文件格式保存前面所有字节的 SHA-1。五份原文件的尾部校验均匹配，
补丁重新计算尾部，避免产生校验不一致的字节码文件。代码修改限于一个闭包引用的两个
操作数字节；其余字节变化仅为该 20 字节尾部。

每份补丁文件重新用 hbctool 解析，核对导出引用确实指向已确认的空函数，
并确认该模块其余指令及完整函数表未变化。恢复引用和原尾部后，文件与固件原文件
逐字节相同。运行时使用的原文件、补丁文件 SHA-256 常量在各版本 `patch.sh` 中；
它们用于验证真正要写入的内容，不是工作流变更追踪文件。

## 5.18.1 补充分析

5.18.1 的 KPPMainApp 字节码为 4,741,270 字节，包含 17,908 个函数。
模块函数 `8664` 注册为模块 `898`，导出 `8665`，并以 `8673` 为 `modalProps`。
`8673` 包含上述四个图书馆本地化键；该版本 `zh_CN/LC_MESSAGES/mainapp.mo`
确认标题为“云端不可用”，正文为“您必须注册 Kindle 方可查看和下载云端内容。”

修改位置是模块函数中的这一对指令，仅替换 `CreateClosure` 的最后一个操作数：

```text
CreateClosure r1, r2, 8665   →   CreateClosure r1, r2, 8643
PutById r3, r1, 1, "invokeDeviceNotRegisteredDialog"
```

空函数 `8643` 无环境变量，只有 `LoadConstUndefined r0; Ret r0`。
沿依赖数组核对，图书馆模块 `802`（函数 `7473`）的依赖项 `29` 指向模块 `898`，
存入环境槽 `28`，由 `componentDidMount`（`7520`）和 `componentDidUpdate`（`7524`）
调用；两处均不使用弹窗函数的返回值。同名的笔记本弹窗来自不同模块，未被替换。

补丁文件重新解析后，逐函数核对全部指令：除指定闭包操作数外，所有指令和函数表
保持不变；文件其他差异仅为 SHA-1 尾部。恢复操作数并重新计算尾部，结果与固件
原文件逐字节相同。五项本地 shell 测试通过，覆盖实际文件的应用、恢复、幂等、
不匹配构建/内容拒绝、暂存写入失败、读写挂载失败、恢复只读失败及 KUAL 菜单语法。

本次只下载、解包和分析固件，并生成脚本及安装包；没有向 Kindle 安装固件或应用
5.18.1 补丁。该版本的真机弹窗效果尚未验收。

## 与现有 5.16.8 插件的区别

仓库原有 `disablecloud/apply-kpw5-5.16.8.sh` 修改偏移 `1765016`，
将闭包 ID `6825` 改为 `6808`。在这份官方固件中，该导出属于笔记本对话框模块，
其标题、正文来自：

```text
notebook.dialog.error.device_not_registered.title
notebook.dialog.error.device_not_registered.body
```

对应中文为“需要登录”和“要开始创建笔记本，请登录并将 Kindle 关联到您的账户。”
它与上面的图书馆“云端不可用”弹窗是不同入口。本次保留现有 `disablecloud` 文件，
本目录的插件只处理图书馆入口，不复用旧偏移。旧脚本也没有更新 Hermes 的文件尾部。

## 验证范围

`test_patch.py` 支持上述五个版本，以实际提取的 KPPMainApp 文件运行插件，检查
应用/恢复、重复执行、错误构建及其他文件修改的拒绝行为；对共用脚本结构检查
暂存写入失败、挂载失败和恢复只读失败时的行为。还检查 shell 语法、KUAL XML/JSON
菜单及动作。2026-10-05 已验证原有四个版本，2026-10-23 使用 `--version 5.18.1`
验证新增版本。

以上是本地静态分析和脚本验证记录，不代表对应版本 Kindle 的真机 UI 验收结果。
