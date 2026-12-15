# Kindle Oasis 3（KO3）5.15.1 去云端弹窗

仅适用于已越狱的 Oasis 3（2019）5.15.1，构建号 3889290042。
关闭未注册设备进入图书馆时的“云端不可用”提示，不提供云端服务。
已在官方固件文件上验证修改与恢复，尚未真机验证。

## 安装和使用

按现有启动方式二选一。先解压，复制对应目录到 Kindle USB 根目录，安全弹出并拔线。

- KUAL 版：合并 extensions 目录，保留其他插件。在 KUAL 打开 Cloud popup Oasis3 5.15.1，
  选择 Disable Cloud popup 关闭，或 Restore original 恢复。
- 书库脚本版：仅适用于已经能从书库运行 .sh 的设备。将 documents 内的两个脚本复制到
  Kindle 的 documents 目录，在书库点击 Disable 结尾的脚本关闭，或 Restore 结尾的脚本恢复。

操作中不要关机或插线。看到 CloudClosure done 后手动重启。删除插件或升级固件前先恢复并重启。
失败时查看 USB 根目录 cloudclosure-oasis3-5.15.1.log。版本或文件不匹配时不会写入。
如用过旧版 disablecloud，请先用原插件恢复。若日志提示 could not restore read-only root，
文件可能已替换，请通过 SSH 执行 /bin/mount -o remount,ro / 并确认成功后重启。

## 固件核对

[Amazon 官方固件](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_oasis_v2_5.15.1.bin)
的 MD5 为 a42ac1a981d6af0cc9696830206beaef。Hermes 84 中函数 6912 包含四个弹窗文案键。
父函数 6903 在偏移 1329719 引用 invokeDeviceNotRegisteredDialog（6904），
将该引用改为返回 undefined 的空函数 6891，再更新 SHA-1 尾部。安装和恢复均校验完整 SHA-256。
