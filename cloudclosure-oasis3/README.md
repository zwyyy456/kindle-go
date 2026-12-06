# Kindle Oasis 3 5.18.2 去弹窗 — Véra 独立版

适用于 **Kindle Oasis 3（第 10 代，2019）5.18.2**，构建号 `4434550025`：

```text
System Software Version: 025-juno_1802_stinger_zelda-443455
```

关闭未注册设备进入图书馆时的“云端不可用”弹窗，并提供恢复脚本。
设备需已完成 Véra 越狱，并能从书库运行 `.sh` Scriptlet。
其他版本（包括 5.18.2.1.1）不适用本包。

## 安装

1. 在电脑上解压 `cloudclosure-oasis3-5.18.2-vera.zip`。
2. USB 连接 Kindle，将包内 `documents` 中的两个 `.sh` 复制到 Kindle 的 `documents` 文件夹。
3. 安全弹出、拔掉 USB，等待书库刷新。

最终目录为：

```text
Kindle/
└── documents/
    ├── CloudPopup-Oasis3-5.18.2-Disable.sh
    └── CloudPopup-Oasis3-5.18.2-Restore.sh
```

两个脚本各自独立，**不需要 KUAL、`extensions` 或其他配套文件**。
不需要重新刷机，也不要把分析用的固件 `.bin` 复制到 Kindle。
如果脚本不显示或不能启动，先确认 Véra 的 Scriptlet 支持安装正确；
[官方说明](https://kindlemodding.org/jailbreaking/whats-next/installing-homebrew.html)
介绍了从 `documents` 启动脚本的方式。

## 关闭与恢复

- 关闭：在书库点击 `CloudPopup-Oasis3-5.18.2-Disable`。
- 恢复：在书库点击 `CloudPopup-Oasis3-5.18.2-Restore`。

看到 `CloudClosure done; restart Kindle` 后，通过系统菜单重启。
脚本不自动重启。重复操作会提示已处于目标状态；如果上次操作后尚未重启，仍需重启。
执行过程中不要关机或连接 USB。

处理的提示标题是“云端不可用”，正文是“您必须注册 Kindle 方可查看和下载云端内容。”
补丁只关闭图书馆提示，不注册设备、不提供云端服务，也不改动笔记本注册提示。

## 日志、校验和卸载

日志位于 Kindle USB 根目录 `cloudclosure-oasis3-5.18.2.log`。
脚本会核对构建及整个应用文件；版本不符或已被其他补丁修改的文件会被拒绝。
只有暂存文件完成修改并通过完整校验后，才会替换原文件。

失败时查看日志末尾的本次操作，不要更改版本和校验常量来强行执行。
若日志报告 `could not restore read-only root`，补丁可能已写入；先通过 SSH 执行
`/bin/mount -o remount,ro /` 并确认成功，再通过系统菜单重启。

卸载时先运行 Restore，确认成功并重启，再删除这两个 `.sh` 文件。
仅删除脚本不会撤销补丁。升级系统前先恢复，升级后不要继续使用本包。

## 验证与源码

已完成官方固件字节码分析、完整差异复核、恢复一致性和安装包脚本测试；
**尚未在 Oasis 3 真机上验证**。

源码中的 `analysis.md` 记录定位依据，`patch.sh` 是唯一维护的核心脚本。
打包时将完整代码嵌入关闭、恢复两个 Scriptlet；ZIP 不包含 Amazon 应用文件。

```sh
python3 cloudclosure-oasis3/build_package.py --output /private/tmp/cloudclosure-oasis3-5.18.2-vera.zip
python3 cloudclosure-oasis3/test_package.py \
  --firmware-directory /path/to/extracted/5.18.2 \
  --package /private/tmp/cloudclosure-oasis3-5.18.2-vera.zip
```

分析脚本需要 [Sighery/hbctool](https://github.com/Sighery/hbctool)，输入目录包含
`KPPMainApp.js.hbc`、`version.txt` 和 `mainapp.mo`：

```sh
PYTHONPATH=/path/to/hbctool python3 cloudclosure-oasis3/analyze_firmware.py /path/to/extracted/5.18.2
```

分析会生成测试用 `.patched` 文件；测试直接读取最终 ZIP 中的两个脚本。
