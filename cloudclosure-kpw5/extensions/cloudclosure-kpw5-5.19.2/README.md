# KPW5 5.19.2 云端图书馆弹窗补丁

适用于 Kindle Paperwhite 第 11 代（KPW5），固件构建：
`040-juno_1902_malbec_bellatrix-467076`。

需要已越狱并安装 KUAL。将本目录复制到 Kindle 的 `extensions/`，打开
KUAL → **Cloud popup PW5 5.19.2** → **Disable Cloud popup**。
成功后手动重启 Kindle。撤销时选择 **Restore original**，成功后同样手动重启。

插件只屏蔽图书馆的“云端不可用 / 您必须注册 Kindle 方可查看和下载云端内容”
弹窗。它不会注册设备或恢复云端服务，也不修改 OTA 更新程序。

执行前校验固件构建和整个 KPPMainApp 文件的 SHA-256。不匹配时拒绝写入；
已修改 KPPMainApp 的其他补丁需先用各自的恢复功能恢复原文件。
写入先在同一目录准备、校验完整文件，再通过重命名替换，并恢复根分区只读。
重复应用或恢复不会再次写入。日志：`/mnt/us/cloudclosure-kpw5-5.19.2.log`。

已完成固件静态分析、Hermes 字节码和文件校验、应用/恢复本地验证；
尚未完成该版本 Kindle 真机验收。
