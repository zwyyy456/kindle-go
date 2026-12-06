# Cloud popup Scribe2022 5.16.2.0.1 — KUAL

仅适用于 Kindle Scribe 2022（第 1 代）固件 **5.16.2.0.1**，OTA build **4097500002**。设备须已越狱并能以 root 运行脚本。本包只关闭书库的“云端不可用：您必须注册 Kindle 方可查看和下载云端内容”提示，不提供云端服务或注册功能。

脚本核对固件内部版本及整个目标文件的 SHA-256；版本不符或文件被其他补丁修改时拒绝写入。关闭和恢复均可重复执行；两种安装包修改的是同一处内容，任选一种即可。

成功后请通过系统菜单重启 Kindle。恢复、卸载或更新固件前，先运行恢复并确认成功，再删除插件文件；直接删除插件不会恢复弹窗。

日志：Kindle 根目录 `cloudclosure-scribe2022-5.16.2.0.1.log`。若提示失败，先查看日志；如果日志提示无法恢复只读挂载，文件可能已经替换，请通过 SSH 执行 `/bin/mount -o remount,ro /`，解决挂载问题后再操作。不要在失败后直接当作安装成功。

已在电脑上使用此固件原始文件验证补丁、完整恢复和异常路径，尚未进行 Scribe 2022 真机验证。

## 安装与运行

1. 先确认设备上的 KUAL 可以正常打开。本包不包含 KUAL 或越狱组件。
2. 解压 ZIP，把 `extensions` 合并复制到 Kindle 根目录，保留其中 `cloudclosure-scribe2022-5.16.2.0.1` 子目录。
3. 打开 KUAL → `Cloud popup Scribe2022 5.16.2.0.1`，选择 `Disable Cloud popup`。
4. 显示成功后，通过系统菜单重启 Kindle。
5. 恢复时选择同一菜单中的 `Restore original`，成功后重启。

本包只需复制 `extensions`，无须复制独立 Scriptlet 包的 `documents`。
