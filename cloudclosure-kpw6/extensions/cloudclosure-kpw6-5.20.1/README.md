# Cloud popup PW6 5.20.1 — KUAL 菜单

关闭未注册 Kindle 进入图书馆时的“登录注册 Kindle”弹窗，并提供恢复菜单。
适用于 KPW6（Paperwhite 第 12 代，2024）5.20.1，且构建为：

```text
System Software Version: 050-juno_2001_sangria_bellatrix4-489390
```

## 启动器与安装

本包是标准 KUAL JSON 菜单扩展，不包含启动器。5.20.1 请使用
[KUAL Next](https://github.com/thiagokokada/kual-next)，它支持现有 KUAL 的
`extensions`、`config.xml` 和 `menu.json` 格式，并要求越狱及 SH Integration。
安装启动器请按其官方 README 操作。旧 Java KUAL 在现代固件上的支持不能据此推定。
如果只需要这两个操作，可直接使用独立 Véra Scriptlet 包。

1. 在电脑上解压 `cloudclosure-kpw6-5.20.1-kual.zip`。
2. USB 连接 Kindle，将包内的 `extensions` 文件夹合并到 Kindle USB 根目录。
3. 安全弹出并拔掉 USB，打开 KUAL Next，找到 `Cloud popup PW6 5.20.1`。

最终目录为：

```text
Kindle/
└── extensions/
    └── cloudclosure-kpw6-5.20.1/
        ├── config.xml
        ├── menu.json
        └── patch.sh
```

不需要把固件 `.bin` 复制到 Kindle。

## 使用与卸载

- `Disable Cloud popup`：关闭弹窗。
- `Restore original`：恢复固件原始字节码。

操作完成显示 `CloudClosure done; restart Kindle`；通过系统菜单重启后生效。
脚本不自动重启，重复执行同一操作不会再次改写文件。如果显示已处于目标状态，
但上次操作后尚未重启，仍需重启。执行期间不要关机或连接 USB。

日志保存在 Kindle USB 根目录 `cloudclosure-kpw6-5.20.1.log`。
脚本会拒绝构建不匹配或已被其他补丁改动的应用文件。修改后的临时文件通过完整
校验后才会替换原文件。若失败，查看日志末尾的本次操作，不要绕过版本或内容检查。
若日志报告恢复只读挂载失败，补丁可能已写入；先经 SSH 执行
`/bin/mount -o remount,ro /` 并确认成功，再按系统菜单重启。

卸载时先选择 `Restore original`，确认成功并重启，再删除
`extensions/cloudclosure-kpw6-5.20.1`。仅删除目录不会撤销已应用的补丁。
系统更新后需重新分析对应固件，不要继续使用本包。

该扩展只关闭图书馆注册弹窗，不注册设备、不解锁云端服务，也不改变笔记本的注册提示。
它与独立 Véra 包使用相同补丁，可以互相关闭/恢复，无需同时安装。

本包经过本地字节码和脚本验证，尚未完成 KPW6 或 KUAL Next 真机验证。
