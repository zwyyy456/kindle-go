# Oasis 3 5.18.2 分析记录

分析日期：2026-11-06。

## 官方固件

从 Amazon 官方存储下载
[update_kindle_all_new_oasis_v2_5.18.2.bin](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_oasis_v2_5.18.2.bin)，
大小为 359,287,926 字节。KindleTool 读取包头为 `SP01` 签名封装、`FB03` Recovery V2、
平台 `Zelda`、目标 OTA `4434550025`。设备列表包含 Oasis 3 的 8GB、32GB Wi-Fi、
香槟金 32GB，以及不同地区的 32GB 蜂窝网络版本，共六个设备变体。
读取包头不包含数字签名验证。

按归档内 `update-payload.dat` 核对 `rootfs.img.gz` 的 MD5，通过后解压出
536,870,912 字节的 Ext 文件系统。提取版本、本地化和
`/app/KPPMainApp/js/KPPMainApp.js.hbc`，实际构建为：

```text
System Software Version: 025-juno_1802_stinger_zelda-443455
```

## 弹窗入口

KPPMainApp 使用 Hermes bytecode 84，大小 4,964,489 字节，包含 18,832 个函数。
通过 Sighery/hbctool 解析，以下四个本地化键唯一对应 `modalProps` 函数 `8920`：

```text
library.dialog.error.cloud_not_available.error_header
library.dialog.error.cloud_not_available.error_body
library.dialog.error.cloud_not_available.register_button
library.dialog.error.cloud_not_available.close_button
```

中文本地化确认标题为“云端不可用”，正文为“您必须注册 Kindle 方可查看和下载云端内容。”，
按钮为“注册”和“取消”。

模块 `918`（函数 `8911`）包含该 `modalProps`，导出
`invokeDeviceNotRegisteredDialog`（`8912`）。图书馆模块 `822`（函数 `7710`）
的依赖项 `29` 指向模块 `918`，存入环境槽 `28`。`componentDidMount`（`7757`）
和 `componentDidUpdate`（`7761`）从此槽调用弹窗，均不使用返回值。

另一个同名函数 `7025` 属于笔记本模块 `774`（函数 `7024`）。笔记本模块 `936`
通过依赖项 `37`、环境槽 `36` 使用该导出，调用者会使用 Promise 的 `.catch`；
创建笔记本的模块 `943` 也依赖 `774`。本补丁不修改这些路径。

## 修改与恢复

修改模块函数 `8911` 的第 `16` 条指令（从零计数）：

```text
CreateClosure r1, r2, 8912  →  CreateClosure r1, r2, 8890
PutById r3, r1, 1, "invokeDeviceNotRegisteredDialog"
```

空函数 `8890` 无捕获环境，只有隐含 this 参数，指令为
`LoadConstUndefined r0; Ret r0`。

| 位置 | 零基偏移 | 修改 |
| --- | ---: | --- |
| 闭包函数 ID | 2,274,307 | 小端 UInt16：`d0 22` → `ba 22` |
| Hermes SHA-1 尾部 | 4,964,469 | 重算前面所有字节的 SHA-1，写入 20 字节 |

原文件尾部校验通过。补丁文件重新解析后，核对全部函数头和指令，只有该闭包操作数
发生变化；逐字节确认完整文件其余差异仅为 SHA-1 尾部。恢复原引用并重新计算尾部后，
与此次提取的官方文件逐字节相同。整文件 SHA-256 常量保存在 `patch.sh`，用于运行时内容验证。

系统构建和应用内容均匹配时才允许修改；暂存文件校验成功后替换目标文件。
该固件的 `mntroot` 包装脚本无条件返回 0，因此直接调用其内部使用的 `/bin/mount`
检查实际重挂载结果。

## 验证范围

测试实际 ZIP 中的两个独立 Scriptlet，每次仅提供当前脚本，不安装公共核心文件。
覆盖应用/恢复/重复运行、文件权限、Hermes 尾部、构建和内容不匹配拒绝、闭包或尾部
写入失败、写入丢失、文件替换失败、读写挂载失败，以及恢复只读失败后的报告和文件状态。
同时检查 ZIP 完整性、包内目录和 shell 语法。

挂载、屏幕提示和同步使用本地主机替身；没有连接 Kindle、安装固件或运行真机 UI 测试。

补充 KUAL 菜单包：打包时使用同一份 `patch.sh`，新增 XML/JSON 菜单和安装说明。
`test_package.py --format kual` 从 ZIP 解析菜单并执行实际菜单动作，覆盖相同的
应用、恢复及失败处理行为；默认模式继续验证 Véra 独立版。
