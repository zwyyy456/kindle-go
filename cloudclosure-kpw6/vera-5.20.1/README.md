# Cloud popup PW6 5.20.1 — Véra

关闭未注册 Kindle 进入图书馆时的“登录注册 Kindle”弹窗，并可恢复原状。
需要 KPW6（Paperwhite 第 12 代，2024）、固件 5.20.1，以及已完成 Véra 越狱和
Scriptlet 支持的设备。依据 [KindleModding 安装说明](https://kindlemodding.org/jailbreaking/whats-next/installing-homebrew.html)，
`documents` 中的 `.sh` 文件会作为书籍显示并可点击执行。

仅支持这个具体构建：

```text
System Software Version: 050-juno_2001_sangria_bellatrix4-489390
```

## 安装

1. 在电脑上解压 `cloudclosure-kpw6-5.20.1-vera.zip`。
2. 用 USB 连接 Kindle，将压缩包 `documents` 里的两个 `.sh` 文件复制到 Kindle 的 `documents` 文件夹。
3. 安全弹出 Kindle 并拔掉 USB，等待书库刷新。

最终目录为：

```text
Kindle/
└── documents/
    ├── CloudPopup-PW6-5.20.1-Disable.sh
    └── CloudPopup-PW6-5.20.1-Restore.sh
```

两个文件各自包含完整逻辑，不依赖 `extensions`、KUAL 或彼此。无需复制其他项目，
也无需安装分析时下载的固件 `.bin`。如果 `.sh` 没有出现在书库中，先确认 Véra 的
Scriptlet 支持已经安装，且能启动其他 `.sh` 文件。

## 关闭与恢复

- 关闭：在书库点击 `CloudPopup-PW6-5.20.1-Disable`，等待显示 `CloudClosure done; restart Kindle`，再通过系统菜单重启。
- 恢复：点击 `CloudPopup-PW6-5.20.1-Restore`，等待完成，再通过系统菜单重启。
- 重复执行同一操作会显示 `Already in requested state`，不会再次改写文件；若上次成功后尚未重启，仍需重启。

脚本不会自动重启。操作期间请勿关机或重新连接 USB。它只关闭图书馆注册弹窗，
不提供云端服务，也不改动笔记本注册提示。

## 日志、拒绝条件与卸载

日志位于 Kindle USB 根目录 `cloudclosure-kpw6-5.20.1.log`，关闭和恢复共用此日志。
脚本会验证固件构建、完整应用文件、修改后的完整文件及 Hermes 校验尾部；先在同一
目录准备好文件，校验成功后才替换原文件。不匹配的构建或其他补丁修改过的文件会被拒绝。

若看到失败提示，查看日志末尾的本次操作。不要更改脚本中的版本或校验值来强行执行。
若日志报告恢复只读挂载失败，补丁可能已写入；先通过 SSH 执行
`/bin/mount -o remount,ro /` 并确认成功，再按系统菜单重启。

卸载时先运行 Restore，确认成功并重启，再删除这两个 `.sh` 文件。只删除 Scriptlet
不会撤销系统文件中的补丁。恢复操作可还原到该固件的原始字节码；系统更新后不要沿用本包。

本包经过本地字节码和脚本验证，尚未完成 KPW6 真机验证。
