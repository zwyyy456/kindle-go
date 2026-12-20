# KPW3 图书馆去云端弹窗

适用于已越狱的 Kindle Paperwhite 第 7 代（2015）。关闭未注册设备进入图书馆时的
“云端不可用”提示，可恢复。不会注册设备、开通云端服务或关闭笔记本注册提示。

## 选择版本

在设备信息中查看完整固件版本，选择文件名中版本号完全相同的 ZIP。

| 固件版本 | 构建号 | KUAL 菜单 |
| --- | --- | --- |
| 5.16.2.1.1 | 4097470002 | Cloud popup PW3 5.16.2.1.1 |
| 5.16.2.1 | 4064640031 | Cloud popup PW3 5.16.2.1 |

两个版本有独立的构建检查，安装包不能混用。按已有的启动方式二选一。
无需重新刷机或复制固件文件。安装包不含越狱工具、启动器或 Amazon 应用文件。

## 安装与使用

先在电脑上解压。以下以 5.16.2.1.1 为例，5.16.2.1 使用对应的同名版本文件。

- **KUAL 版**（`-kual.zip`）需要能正常启动 KUAL。把 `extensions` 合并到 Kindle USB 根目录，
  保留其他插件。安全弹出并拔线，在 KUAL 中打开表中对应菜单，选择 **Disable Cloud popup**
  关闭，或 **Restore original** 恢复。
- **书库脚本版**（`-vera.zip`）仅适用于已能从书库运行 .sh 的设备。把包内 `documents`
  中的两个脚本复制到 Kindle 的 `documents` 目录。安全弹出并拔线，等待书库刷新。
  点击 `CloudPopup-PW3-5.16.2.1.1-Disable` 关闭，或点击以 `Restore` 结尾的脚本恢复。
  两个脚本可独立运行，无需 KUAL。

看到 `CloudClosure done; restart Kindle` 后，通过系统菜单手动重启。
重复执行同一操作会提示已处于目标状态。如果上次操作后尚未重启，仍需重启。
执行期间不要关机或连接 USB。

## 日志与卸载

日志位于 Kindle USB 根目录，文件名为 `cloudclosure-kpw3-<固件版本>.log`。
脚本检查固件构建和应用的完整内容，拒绝不匹配或已被其他补丁修改的文件。
它先修改临时文件并校验完整结果，再替换原文件。

失败时查看日志末尾的本次操作，不要修改版本或校验常量强行执行。
若报告 `could not restore read-only root`，补丁可能已写入。通过 SSH 执行
`/bin/mount -o remount,ro /` 并确认成功，再按系统菜单重启。

卸载或升级固件前先恢复并重启，再删除 `extensions` 下对应的插件子目录或两个书库脚本。
仅删除插件文件不会撤销补丁。升级后请使用与新固件匹配的安装包。

## 验证与源码

已完成固件字节码分析和本地脚本测试，**尚未在 KPW3 真机上验证**。
仓库中的 `analysis.md` 记录定位依据。分析使用 [Sighery/hbctool](https://github.com/Sighery/hbctool)。
将提取的 `KPPMainApp.js.hbc`、`version.txt` 和 `mainapp.mo` 放入以版本号命名的子目录。

```sh
version=5.16.2.1.1
PYTHONPATH=/path/to/hbctool python3 cloudclosure-kpw3/analyze_firmware.py "/path/to/firmware/$version"
python3 cloudclosure-kpw3/build_packages.py --version "$version" --output-dir .
python3 cloudclosure-kpw3/test_patch.py --firmware-root /path/to/firmware --version "$version"
```
