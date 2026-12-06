# Oasis 3 5.18.2 去弹窗 — KUAL 菜单版

适用于已越狱并能正常启动 KUAL 的 Kindle Oasis 3（第 10 代，2019），
固件必须为 **5.18.2，构建 4434550025**：

```text
System Software Version: 025-juno_1802_stinger_zelda-443455
```

本包提供标准 KUAL JSON 菜单，不包含启动器。5.18.2.1.1 等其他固件版本不适用。

## 安装与使用

1. 解压 `cloudclosure-oasis3-5.18.2-kual.zip`。
2. USB 连接 Kindle，把包内 `extensions` 合并到 Kindle USB 根目录，保留其他插件。
3. 安全弹出、拔掉 USB，打开 KUAL → **Cloud popup Oasis3 5.18.2**。
4. 选择 **Disable Cloud popup** 关闭提示，或 **Restore original** 恢复原状。
5. 显示 `CloudClosure done; restart Kindle` 后，通过系统菜单重启。

安装后的目录：

```text
Kindle/
└── extensions/
    └── cloudclosure-oasis3-5.18.2/
        ├── config.xml
        ├── menu.json
        └── patch.sh
```

脚本不会自动重启。重复执行同一操作不会再次改写文件；若上次成功后尚未重启，仍需重启。
运行期间不要关机或连接 USB。不需要复制固件 `.bin` 或重新刷机。

该插件关闭图书馆中的“云端不可用 / 您必须注册 Kindle 方可查看和下载云端内容。”提示。
它与 Véra 独立版使用同一份补丁，可互相关闭、恢复；任选一种安装方式即可。

## 日志与卸载

日志位于 Kindle USB 根目录 `cloudclosure-oasis3-5.18.2.log`。
脚本会检查具体构建及整个应用文件，拒绝不匹配或被其他补丁修改过的内容。
修改在暂存文件中完成，经完整校验后才替换原文件。

失败时查看日志末尾的本次操作，不要修改校验常量强行执行。
若报告 `could not restore read-only root`，补丁可能已写入；先通过 SSH 执行
`/bin/mount -o remount,ro /` 并确认成功，再通过系统菜单重启。

卸载或升级系统前，先运行 **Restore original**，确认成功并重启，再删除插件目录。
仅删除目录不会撤销补丁。升级系统后不要沿用本包。

已完成字节码分析、恢复一致性和本地菜单脚本测试，尚未进行 Oasis 3 真机验收。

源码打包和验证命令：

```sh
python3 cloudclosure-oasis3/build_package.py --format kual --output /private/tmp/cloudclosure-oasis3-5.18.2-kual.zip
python3 cloudclosure-oasis3/test_package.py --format kual \
  --firmware-directory /path/to/extracted/5.18.2 \
  --package /private/tmp/cloudclosure-oasis3-5.18.2-kual.zip
```
