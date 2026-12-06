# Cloud popup PW3 5.16.2.1

KPW3（Kindle Paperwhite 第 7 代，2015）的图书馆云端弹窗插件。
提供关闭和恢复两个 KUAL 菜单项。

支持固件 **5.16.2.1**，具体构建为：

```text
System Software Version: 031-juno_160201_muscat_wario-406464
```

安装前提：设备已越狱，并且传统 KUAL 能正常启动。
本包不包含越狱工具或 KUAL 启动器。**5.16.2.1.1 是另一个版本，不适用本包。**

## 安装

1. 在电脑上解压 `cloudclosure-kpw3-5.16.2.1-kual.zip`。
2. 用 USB 连接 Kindle，把包内 `extensions` 文件夹合并到 Kindle USB 根目录。
3. 安全弹出并拔掉 USB，打开 KUAL，进入 `Cloud popup PW3 5.16.2.1`。

最终目录结构：

```text
Kindle/
└── extensions/
    └── cloudclosure-kpw3-5.16.2.1/
        ├── config.xml
        ├── menu.json
        └── patch.sh
```

如果设备已存在 `extensions`，合并其中的子目录，保留其他插件。
分析用的固件 `.bin` 无需复制到 Kindle，也不需要重新刷机。

## 关闭与恢复

- **Disable Cloud popup**：关闭未注册设备进入图书馆时的“云端不可用”弹窗。
- **Restore original**：还原该固件的原始应用文件。

看到 `CloudClosure done; restart Kindle` 后，通过系统菜单重启 Kindle。
脚本不自动重启。重复执行同一操作会提示已处于目标状态；如果上次操作后尚未重启，
仍需重启才能生效。执行期间不要关机或连接 USB。

补丁只关闭标题为“云端不可用”、正文为“您必须注册 Kindle 方可查看和下载云端内容。”
的图书馆提示，不会注册设备或开通云端服务。

## 日志与卸载

日志位于 Kindle USB 根目录 `cloudclosure-kpw3-5.16.2.1.log`。
脚本会检查固件构建和应用的完整内容，不匹配或已被其他补丁修改时拒绝写入。
它先修改临时文件并校验完整结果，再替换原文件。

出现失败提示时查看日志末尾的本次操作，不要改动版本或校验常量强行执行。
若报告 `could not restore read-only root`，补丁可能已写入；通过 SSH 执行
`/bin/mount -o remount,ro /` 并确认成功，再按系统菜单重启。

卸载时先运行 **Restore original**，确认成功并重启，然后删除
`extensions/cloudclosure-kpw3-5.16.2.1`。仅删除插件目录不会撤销补丁。
升级系统前先恢复；升级后需要对应固件的插件。

## 验证与源码

已完成官方固件反汇编、完整字节码差异复核、应用/恢复一致性和本地 shell 测试，
**尚未在 KPW3 真机上验证弹窗效果**。

源码中的 `analysis.md` 记录具体定位依据，`analyze_firmware.py` 使用
[Sighery/hbctool](https://github.com/Sighery/hbctool) 从提取的固件文件生成验证用补丁：

```sh
PYTHONPATH=/path/to/hbctool python3 cloudclosure-kpw3/analyze_firmware.py /path/to/5.16.2.1
python3 cloudclosure-kpw3/test_patch.py --firmware-root /path/to/extracted-firmwares
```

分析目录需包含 `KPPMainApp.js.hbc`、`version.txt` 和 `mainapp.mo`；测试读取该目录中的
原始文件、分析生成的 `.patched` 文件以及版本文件。安装包只包含菜单、补丁脚本和
本说明，不包含 Amazon 应用文件。
