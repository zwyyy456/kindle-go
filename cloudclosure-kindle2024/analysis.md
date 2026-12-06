# Kindle 2024 5.20.1 分析记录

分析日期：2026-11-01。目标为 Kindle 2024 基础款（官方名称 Kindle 第 11 代、2024 款）。

## 官方固件

[Amazon 固件列表](https://digprjsurvey.amazon.com/csad/help/node/GKMQC26VQQMM8XSW)
为该型号列出 5.20.1。实际下载文件为
[update_kindle_11th_2024_5.20.1.bin](https://s3.amazonaws.com/firmwaredownloads/update_kindle_11th_2024_5.20.1.bin)，
大小 407,166,429 字节。

KindleTool 读取到 `SP01` 签名封装、`FB03` Recovery V2、平台 `Bellatrix`、
目标 OTA `4893890050`。设备列表为 Kindle Basic 5 (2024) 的
`3KM, 3L2, A89, 3L3, 3L4, 3L6, 3L5` 七个变体。包头读取不包含数字签名验证。

按照包内 `update-payload.dat` 核对 `rootfs.img.gz` 的 MD5，通过后解出
805,306,368 字节的 Ext 文件系统。提取版本文件、中文 `mainapp.mo` 和
`/app/KPPMainApp/js/KPPMainApp.js.hbc`，实际构建为：

```text
System Software Version: 050-juno_2001_rossini_bellatrix-489389
```

## 字节码与入口

应用文件为 Hermes bytecode 84，10,034,592 字节、36,587 个函数。
整文件 SHA-256 与此前独立分析的 KPW6 5.20.1 应用一致，因此其调用关系相同；
系统构建不同，运行时校验使用本机型的 `rossini_bellatrix-489389`。
本次仍从新下载的固件重新定位并解析全部指令，未直接复制旧固件的分析结果文件。

四个图书馆本地化键为：

```text
library.dialog.error.cloud_not_available.error_header
library.dialog.error.cloud_not_available.error_body
library.dialog.error.cloud_not_available.register_button
library.dialog.error.cloud_not_available.close_button
```

中文标题为“登录注册 Kindle”，正文为“如需查看和下载云端图书馆中的图书，请登录并将此 Kindle 注册到您的亚马逊账户。”
两处组件使用这组文案：

1. 模块函数 `14758` 的 `modalProps` 为 `14767`，导出弹窗函数 `14759`。图书馆模块 `1377` 的依赖项 `28` 指向该模块 `1457`，存入环境槽 `27`；`componentDidMount`（`13669`）与 `componentDidUpdate`（`13673`）调用时都不使用返回值。
2. `DeviceNotRegisteredDialogContent`（`15004`）由模块 `1473` 导出，被新图书馆模块 `1471` 的依赖项 `30` 引用。组件 `14930` 的 `useEffect` 回调 `14988` 在未注册时调用 `launchLibraryDialog("library.device.not.registered.dialog", …)`，由 `14989` 渲染弹窗。回调只处理该提示，返回 `undefined`，没有清理回调。

两条入口均替换为固件现有的空函数 `14621`，其环境大小为 0、隐含 this 参数数为 1，
指令只有 `LoadConstUndefined r0; Ret r0`。笔记本的同名注册函数属于模块 `1267`，
其 Promise 调用者保持原状。相同应用内容的详细调用追踪见
[KPW6 分析记录](../cloudclosure-kpw6/analysis.md)。

## 修改范围

| 位置 | 零基偏移 | 函数 ID 变化 | 字节变化（小端 UInt16） |
| --- | ---: | --- | --- |
| 模块函数 `14758`，指令 `16` | 4,262,050 | `14759` → `14621` | `a7 39` → `1d 39` |
| 组件函数 `14930`，指令 `334` | 4,290,068 | `14988` → `14621` | `8c 3a` → `1d 39` |
| Hermes SHA-1 尾部 | 10,034,572 | 重算前面所有字节的 SHA-1 | 20 字节 |

原文件尾部校验通过。补丁重新解析后逐函数比较全部指令和函数表，除两个闭包操作数外
没有变化；另外逐字节确认完整文件其他差异只在 SHA-1 尾部。恢复原引用并重算尾部后，
与本次提取的官方文件逐字节相同。原始与补丁文件的 SHA-256 在 `patch.sh` 中用于运行时校验。

固件内 `mntroot` 包装器无条件 `exit 0`，脚本直接使用其内部的 `/bin/mount`
执行读写/只读重挂载并检查退出码。暂存文件完整校验通过后才替换原文件。

## 验证范围

`test_package.py` 读取实际交付 ZIP，分别单独执行两个 Scriptlet；每次只在测试目录
写出一个脚本，验证它不需要另一个脚本或公共核心文件。覆盖应用/恢复/重复运行、
权限保留、Hermes 尾部、错误构建和内容拒绝、第二次写入失败、尾部写入失败、
写入丢失、文件替换失败、挂载失败以及只读恢复失败的报告和文件状态。

挂载、屏幕提示、同步和故障注入通过主机替身处理；ZIP 完整性和 shell 语法也会检查。
没有连接 Kindle，没有安装固件或执行真机 UI 测试。
