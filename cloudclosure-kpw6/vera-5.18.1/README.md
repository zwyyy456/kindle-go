# KPW6 5.18.1 去云端弹窗 · 书库脚本版

仅适用于已能从书库运行 .sh 脚本的 Kindle Paperwhite 第 12 代（2024），固件 5.18.1，构建号 4417550025。
只关闭未注册设备进入图书馆时的云端提示，不能启用云端服务。尚未真机验证。

1. 解压 ZIP，将 documents 内的两个 .sh 文件复制到 Kindle 的 documents 目录。
2. 安全弹出并拔线，等待书库刷新。无需安装 KUAL。
3. 点击 CloudPopup-PW6-5.18.1-Disable 关闭，或 CloudPopup-PW6-5.18.1-Restore 恢复。

操作期间不要关机或插线。看到 CloudClosure done 后手动重启。删除插件或升级固件前先恢复并重启。
构建或文件校验不符会拒绝写入。失败时查看 USB 根目录 cloudclosure-kpw6-5.18.1.log。
若日志提示 could not restore read-only root，文件可能已替换，请通过 SSH 执行
`/bin/mount -o remount,ro /` 并确认成功后重启。
