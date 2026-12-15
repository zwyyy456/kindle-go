# Cloud popup PW6

## 5.18.1

仅适用于 KPW6 构建 4417550025。进入图书馆时的“云端不可用”提示可关闭或恢复。
选择 [KUAL 菜单版](extensions/cloudclosure-kpw6-5.18.1/README.md)
或 [Véra 书库脚本版](vera-5.18.1/README.md)。已完成固件文件测试，尚未真机验证。

[Amazon 官方固件](https://s3.amazonaws.com/firmwaredownloads/update_kindle_all_new_paperwhite_12th_5.18.1.bin)
共 357,183,109 字节，rootfs.img.gz 的 MD5 与清单一致（10536183a0560e1115ba605e57a0a9f9）。
在 17,908 个函数中，8673 包含全部四个提示文案键。8664 在偏移 2199933 引用弹窗函数
8665，补丁将该引用指向空函数 8643 并更新 Hermes SHA-1 尾部。恢复后与原文件逐字节一致。

复用下方构建和测试命令时，两条命令均追加 `--version 5.18.1`，并将固件目录换为
5.18.1 的提取目录。分析脚本按 version.txt 识别构建。

## 5.20.1

关闭未注册设备进入图书馆时的云端注册弹窗，并提供完整恢复操作。
5.20.1 的中文标题为“登录注册 Kindle”，正文为“如需查看和下载云端图书馆中的图书，请登录并将此 Kindle 注册到您的亚马逊账户。”

适用于 KPW6（Kindle Paperwhite 第 12 代，2024）5.20.1 的以下构建：

```text
System Software Version: 050-juno_2001_sangria_bellatrix4-489390
```

脚本会同时检查构建标识和 KPPMainApp 文件内容。其他构建、其他版本及已被其他补丁
修改的文件会被拒绝；固件版本号同为 5.20.1 也不代表文件相同。

安装方式二选一：

- [Véra 独立 Scriptlets](vera-5.20.1/README.md)：只需把两个 `.sh` 复制到 `documents`，无需 `extensions`。
- [KUAL 菜单扩展](extensions/cloudclosure-kpw6-5.20.1/README.md)：提供关闭和恢复菜单，5.20.1 使用 KUAL Next。

两种入口使用同一份补丁，状态互通；无需同时安装。它只关闭图书馆注册提示，
不会注册设备、解锁云端服务或关闭笔记本的注册提示。没有自动重启功能。

### 5.20.1 源码与验证

[分析记录](analysis.md) 包含官方固件来源、两个弹窗入口、修改位置及验证范围。
核心逻辑位于 `extensions/cloudclosure-kpw6-5.20.1/patch.sh`；打包时将完整逻辑嵌入
两个独立 Scriptlet，避免维护多个手工副本。ZIP 不包含 Amazon 固件或应用字节码。

```sh
python3 cloudclosure-kpw6/build_packages.py --output-dir /private/tmp/cloudclosure-kpw6-packages
python3 cloudclosure-kpw6/test_packages.py \
  --firmware-directory /private/tmp/kpw6-firmware-analysis/5.20.1 \
  --package-directory /private/tmp/cloudclosure-kpw6-packages
```

测试需要独立分析生成的 `KPPMainApp.js.hbc`、`KPPMainApp.js.hbc.patched` 和
`version.txt`。分析脚本需要 [Sighery/hbctool](https://github.com/Sighery/hbctool)：

```sh
PYTHONPATH=/path/to/hbctool python3 cloudclosure-kpw6/analyze_firmware.py /path/to/extracted/5.20.1
```

已完成本地字节码分析和脚本验证，尚未在 KPW6 真机上验收。
