# Kindle 2024 5.20.1 去弹窗 — Véra 独立版

适用于 **Kindle 2024 基础款（第 11 代、2024 款）5.20.1**，构建号 `4893890050`：

```text
System Software Version: 050-juno_2001_rossini_bellatrix-489389
```

关闭未注册设备进入图书馆时的“登录注册 Kindle”弹窗，并提供恢复脚本。
设备需已完成 Véra 越狱，并能从书库运行 `.sh` Scriptlet。
[KindleModding 的安装说明](https://kindlemodding.org/jailbreaking/whats-next/installing-homebrew.html)
介绍了这种运行方式。

## 安装

1. 在电脑上解压 `cloudclosure-kindle2024-5.20.1-vera.zip`。
2. USB 连接 Kindle，将包内 `documents` 中的两个 `.sh` 文件复制到 Kindle 的 `documents` 文件夹。
3. 安全弹出、拔掉 USB，等待书库刷新。

最终目录：

```text
Kindle/
└── documents/
    ├── CloudPopup-Kindle2024-5.20.1-Disable.sh
    └── CloudPopup-Kindle2024-5.20.1-Restore.sh
```

两个脚本各自独立，**不需要 KUAL、`extensions` 或其他配套文件**。
无需将分析用的固件 `.bin` 放入 Kindle，也不需要重新刷机。
若 `.sh` 没有显示或无法运行，先确认设备的 Scriptlet 支持已正确安装。

## 关闭与恢复

- 关闭弹窗：在书库点击 `CloudPopup-Kindle2024-5.20.1-Disable`。
- 恢复原状：在书库点击 `CloudPopup-Kindle2024-5.20.1-Restore`。

看到 `CloudClosure done; restart Kindle` 后，通过系统菜单重启。
脚本不会自动重启。重复点击同一操作会提示已处于目标状态；如果上次成功后还没重启，
仍需重启才能生效。运行期间不要关机或连接 USB。

处理的弹窗正文是“如需查看和下载云端图书馆中的图书，请登录并将此 Kindle 注册到您的亚马逊账户。”
补丁覆盖新旧图书馆中的对应入口，不修改笔记本注册提示，也不提供云端服务。

## 校验、日志与卸载

脚本严格检查系统构建和整个应用文件；其他型号、固件版本或其他补丁改过的文件会被拒绝。
先修改同目录的暂存文件，验证完整结果后才替换原文件。

运行日志在 Kindle USB 根目录：`cloudclosure-kindle2024-5.20.1.log`。
如果提示失败，查看日志末尾的本次操作，不要更改版本和校验常量强行执行。
若报告 `could not restore read-only root`，补丁可能已写入；先通过 SSH 执行
`/bin/mount -o remount,ro /` 并确认成功，再通过系统菜单重启。

卸载时先运行 Restore，确认成功并重启，再删除这两个 `.sh` 文件。
只删除脚本不会撤销补丁。升级系统前先恢复；升级后不要沿用本包。

## 验证与源码

已完成该型号官方固件的字节码分析、完整差异复核、恢复一致性和安装包脚本测试，
**尚未在 Kindle 2024 真机上验收**。

源码目录中的 `analysis.md` 记录定位依据；`patch.sh` 是唯一维护的核心脚本，
打包时将完整代码分别嵌入关闭、恢复两个 Scriptlet。ZIP 不包含 Amazon 应用文件。

```sh
python3 cloudclosure-kindle2024/build_package.py --output /private/tmp/cloudclosure-kindle2024-5.20.1-vera.zip
python3 cloudclosure-kindle2024/test_package.py \
  --firmware-directory /path/to/extracted/5.20.1 \
  --package /private/tmp/cloudclosure-kindle2024-5.20.1-vera.zip
```

分析脚本使用 [Sighery/hbctool](https://github.com/Sighery/hbctool)，输入目录需有
`KPPMainApp.js.hbc`、`version.txt` 和 `mainapp.mo`：

```sh
PYTHONPATH=/path/to/hbctool python3 cloudclosure-kindle2024/analyze_firmware.py /path/to/extracted/5.20.1
```

它生成测试所需的 `.patched` 文件，测试直接执行最终 ZIP 内的两个独立 Scriptlet。
