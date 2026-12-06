# Cloud popup PW6 5.20.1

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

## 源码与验证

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
