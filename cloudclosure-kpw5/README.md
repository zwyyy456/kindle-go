# KPW5 云端图书馆弹窗补丁

这是五个独立的 KUAL 插件，分别适用于 Kindle Paperwhite 第 11 代（KPW5 普通版）
的 5.16.8、5.18.1、5.18.2、5.18.6、5.19.2 固件。每个插件都限制到已分析的具体固件构建，
不适用于其他型号或同版本号的其他构建。

## 安装与恢复

Véra 用户使用 5.18.1 的 [Scriptlet 版安装说明](vera-5.18.1/README.md)，无需 KUAL。
下面是 KUAL 入口的安装方式。

1. 使用已越狱、已安装 KUAL 的对应版本设备。
2. 将 `extensions/cloudclosure-kpw5-版本号/` 复制到 Kindle 的 `extensions/`。
   安装 ZIP 时，解压后应直接得到该目录，避免额外嵌套一层。
3. 在 KUAL 中打开 **Cloud popup PW5 版本号**，选择 **Disable Cloud popup**。
4. 成功后手动重启 Kindle。脚本不会自动重启。
5. 恢复时选择 **Restore original**，成功后再次手动重启。

插件只屏蔽图书馆的“云端不可用 / 您必须注册 Kindle 方可查看和下载云端内容”弹窗。
它不注册设备、不恢复 Amazon 云端服务，也不修改 OTA 更新程序。

## 文件与失败处理

唯一持久化修改是 `/app/KPPMainApp/js/KPPMainApp.js.hbc` 中的图书馆弹窗导出引用，
以及按 Hermes 文件格式重新计算的 SHA-1 文件尾部。恢复操作还原这两处，得到与
固件中原文件逐字节相同的内容。重装固件或升级后应重新使用对应构建的插件。

运行时首先校验 `/etc/version.txt` 的完整构建标识，再用 SHA-256 校验实际 KPPMainApp
文件。原始文件和本插件生成的完整文件是仅有的两种受支持状态；重复执行是幂等的。
校验不匹配时拒绝写入，不覆盖其他插件或用户对 KPPMainApp 的修改。
若已安装其他 KPPMainApp 补丁，包括旧 `disablecloud` 的补丁，需先用对应恢复功能
还原原文件。本插件不自动撤销其他补丁。

修改由 `patch.sh` 完成：在同一目录准备并验证完整临时文件，然后原子重命名替换
目标文件，刷新写入并恢复根分区只读。准备阶段失败不会改变原文件；可捕获的退出
会清理临时文件并尝试恢复只读。若替换完成后恢复只读失败，命令返回失败，修改已
写入，需通过 SSH 检查日志并执行 `mntroot ro`。不得把这类失败当作“没有修改”。

日志路径为 `/mnt/us/cloudclosure-kpw5-版本号.log`。

## 验证

已完成每个固件的 rootfs 校验、Hermes 静态分析、导出引用核对、文件尾部校验，
以及用提取出的实际文件执行 shell 插件的应用、恢复、幂等和拒绝错误输入测试。
真实设备上的弹窗消失、首页正常、恢复后弹窗重新出现仍需对应版本 Kindle 验收。

本地测试需要分析时提取的文件，每个版本子目录应包含 `version.txt`、
`KPPMainApp.js.hbc` 及独立分析生成的 `KPPMainApp.js.hbc.patched`：

```sh
python3 cloudclosure-kpw5/test_patch.py --firmware-root /private/tmp/kpw5-firmware-analysis -v
```

只验证 5.18.1 时，追加 `--version 5.18.1`，无需准备其他版本的提取文件。

测试在临时目录运行实际 shell 脚本，只重定向平台文件路径和挂载、屏幕命令。
它不连接 Kindle、不执行 UI 测试，也不写入真实系统分区。

具体构建、补丁位置和旧插件差异见 [固件分析记录](analysis.md)。
