# KPW6 5.20.1 固件分析记录

分析日期：2026-10-24。目标为 KPW6（Paperwhite 第 12 代，2024），不是 KPW5。

## 固件来源与解包

[Amazon 固件列表](https://digprjsurvey.amazon.co.uk/csad/help/node/GKMQC26VQQMM8XSW)
为 Paperwhite 第 12 代列出 5.20.1。实际下载自 Amazon 官方存储：
[update_kindle_all_new_paperwhite_12th_5.20.1.bin](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_12th_5.20.1.bin)。
文件大小为 411,848,917 字节。

[KindleTool](https://github.com/NiLuJe/KindleTool) 读取到 `SP01` 签名封装中的
`FB03` Recovery V2 包，平台 `Bellatrix4`，目标 OTA `4893900050`。
支持设备标识为 `3J5, 3H8, 3H3, 3H5, 3HA, 33W, 33X, 3JS, 346, 349`。
读取包头不等于验证 Amazon 的数字签名；本包只针对实际提取的构建和应用内容。

解出归档后，按固件自带 `update-payload.dat` 核对 `rootfs.img.gz` 的 MD5，校验通过。
解压得到 805,306,368 字节的 Ext 文件系统，再提取版本文件、中文本地化及
`/app/KPPMainApp/js/KPPMainApp.js.hbc`。版本标识：

```text
System Software Version: 050-juno_2001_sangria_bellatrix4-489390
Kindle 5.20.1 (~~otaVersion~~)
```

KPPMainApp 为 Hermes bytecode 84，共 10,034,592 字节、36,587 个函数。
使用 [Sighery/hbctool](https://github.com/Sighery/hbctool) 反汇编，分析脚本保存在
`analyze_firmware.py`，可从提取的文件重新生成补丁参数与本地验证用字节码。

## 两个图书馆弹窗入口

四个本地化键仍为：

```text
library.dialog.error.cloud_not_available.error_header
library.dialog.error.cloud_not_available.error_body
library.dialog.error.cloud_not_available.register_button
library.dialog.error.cloud_not_available.close_button
```

该版 `mainapp.mo` 的中文标题已变为“登录注册 Kindle”，正文为“如需查看和下载云端
图书馆中的图书，请登录并将此 Kindle 注册到您的亚马逊账户。”按钮为“登录”和“取消”。
这四个键同时存在于两个组件中，因此需要分别处理两个调用入口。

### 旧图书馆入口

模块 `1457`（模块函数 `14758`）导出 `invokeDeviceNotRegisteredDialog`（`14759`），
其 `modalProps` 函数为 `14767`。该调用内部根据 `isLibrary2XEnabled` 在 `ShowModal`
和 `ConfirmationModalV2Launcher` 之间选择。

模块 `1377`（函数 `13619`）的依赖项 `28` 指向 `1457`，存入环境槽 `27`。
`componentDidMount`（`13669`）和 `componentDidUpdate`（`13673`）从该槽调用导出函数，
两处都不使用返回值。修改模块 `14758` 的第 `16` 条指令（从零计数）：

```text
CreateClosure r1, r2, 14759  →  CreateClosure r1, r2, 14621
PutById r3, r1, 1, "invokeDeviceNotRegisteredDialog"
```

### 新图书馆入口

模块 `1473`（函数 `15003`）导出组件 `DeviceNotRegisteredDialogContent`（`15004`），
它包含同一组文案。模块 `1471`（函数 `14926`）的依赖项 `30` 指向 `1473`，
存入环境槽 `27`，由 `dialogContent`（`14989`）渲染。

图书馆组件 `14930` 在 `useEffect` 中传入回调 `14988`。这个回调仅检查当前图书馆
页面及注册状态，再通过 `launchLibraryDialog("library.device.not.registered.dialog", …)`
显示上述组件；所有路径均返回 `undefined`，不提供清理回调。修改 `14930` 的第 `334`
条指令，保留 `useEffect` 本身和相邻的其他生命周期操作：

```text
CreateClosure r6, r1, 14988  →  CreateClosure r6, r1, 14621
Call3 r6, r16, r4, r6, r13
```

两个替换均使用固件现有函数 `14621`，其参数数为 `1`（只有隐含 this）、环境大小为
`0`，指令仅为 `LoadConstUndefined r0; Ret r0`。因此不依赖原回调捕获的环境。

同名的笔记本注册函数属于模块 `1267`（模块函数 `12250`，导出 `12251`），被笔记本
模块 `1486` 通过依赖项 `36`、环境槽 `35` 调用。那些调用依赖 Promise 的 `.catch`，
本补丁不修改该模块。

## 修改范围与恢复

偏移均从文件起点计数，函数 ID 为小端 UInt16：

| 位置 | 偏移 | 原字节 → 补丁字节 |
| --- | ---: | --- |
| 旧图书馆闭包引用 | 4,262,050 | `a7 39` → `1d 39` |
| 新图书馆弹窗回调引用 | 4,290,068 | `8c 3a` → `1d 39` |
| Hermes SHA-1 尾部 | 10,034,572 | 按格式重新计算前面所有字节的 SHA-1 |

原文件的 SHA-1 尾部校验通过。补丁重新解析后，全部函数头和指令保持不变，只有上述
两个闭包操作数发生变化；文件其他差异仅为 20 字节尾部。比较反汇编结构时统一处理
`NaN` 常量的比较语义，并另行逐字节核对完整文件的允许差异范围。
恢复两个操作数并重新计算尾部后，与官方原文件逐字节相同。

运行时的原文件和补丁文件 SHA-256 常量保存在 `patch.sh` 中，用于验证真实内容。
脚本在同目录创建临时文件、应用两处修改和尾部、校验完整结果，然后替换原文件。
重复操作直接报告已在目标状态；构建或内容不匹配时不挂载写入。

固件内的 `mntroot` 包装脚本结尾无条件 `exit 0`，不能可靠地反映挂载失败。
本版直接调用它内部使用的 `/bin/mount -o remount,rw /` 与
`/bin/mount -o remount,ro /`，按真实退出码报告结果。

## 验证范围

- 从最终 ZIP 提取实际 KUAL 脚本和两个独立 Véra Scriptlet，使用真实固件字节码验证应用、恢复、重复执行及两种入口互相恢复。
- 验证错误构建、其他文件修改、读写挂载失败、第二个补丁写入失败、尾部写入失败、写入成功但结果不正确、替换失败和恢复只读失败的行为。
- 验证暂存文件清理、原文件权限、Hermes 尾部、shell 语法、KUAL XML/JSON 菜单动作和 ZIP 完整性。
- 挂载、屏幕提示、同步及故障注入使用本地主机替身；没有连接 Kindle，没有刷入固件，没有执行真机 UI 测试。

本地验证支持补丁结构和脚本行为的结论，不能替代 KPW6 上两种图书馆界面的真机验收。
