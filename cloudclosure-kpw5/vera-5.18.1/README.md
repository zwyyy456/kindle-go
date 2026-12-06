# KPW5 5.18.1 云端弹窗补丁：Véra / Scriptlet 版

适用于已通过 Véra 越狱、能够从图书馆运行 `.sh` Scriptlet 的 Kindle Paperwhite
第 11 代（KPW5 普通版），仅支持以下固件构建：

```text
Kindle 5.18.1
025-juno_1801_malbec_bellatrix-441754
```

不需要安装 KUAL 或 KOReader。Scriptlet 必须能够以 root 权限运行，且系统分区支持
通过 `mntroot rw` 临时挂载为可写。不能仅凭“使用 Véra 越狱”判断其他型号或固件兼容。
Véra 的 Scriptlet 运行方式见 [官方安装说明](https://kindlemodding.org/jailbreaking/whats-next/installing-homebrew.html)。

## 安装

1. 解压 `cloudclosure-kpw5-5.18.1-vera.zip`。
2. 通过 USB 连接 Kindle，将解压得到的 `documents/` 和 `extensions/` 中的内容
   分别复制到 Kindle 同名目录。保留已有书籍、插件和文件；不要用空目录替换原目录。
3. 复制完成后，Kindle 用户盘中的文件位置应为：

   ```text
   documents/
     CloudPopup-PW5-5.18.1-Disable.sh
     CloudPopup-PW5-5.18.1-Restore.sh
   extensions/
     cloudclosure-kpw5-5.18.1/
       patch.sh
   ```

4. 安全弹出 Kindle，拔掉 USB，等待图书馆索引完成。两个 `.sh` 文件会显示为可点击的
   项目；若当前只显示书籍或已下载内容的某类筛选结果，可切换到显示全部项目。

ZIP 中的 `README.md` 留在电脑上阅读即可。不要把整个解压目录放入 `documents/`，
也不要单独把 `patch.sh` 放进去点击；它由两个 Scriptlet 传入操作参数后执行。
此安装包不含固件，不需要重新刷机。

## 关闭弹窗

1. 在 Kindle 原生图书馆中点击 **CloudPopup-PW5-5.18.1-Disable**。
2. 等待脚本执行完成。成功提示为 `CloudClosure done; restart Kindle`；若原本已应用，
   提示为 `CloudClosure already in requested state`。
3. 从 Kindle 设置菜单手动重新启动设备。
4. 重复原来触发“云端不可用”的操作，检查弹窗是否消失，以及首页、本地图书是否正常。

## 恢复弹窗

1. 在 Kindle 原生图书馆中点击 **CloudPopup-PW5-5.18.1-Restore**。
2. 执行成功后，从设置菜单手动重新启动设备。
3. 重复相同操作，确认原始弹窗恢复。

若要卸载，先完成恢复并重启，再删除上述两个 Scriptlet 和
`extensions/cloudclosure-kpw5-5.18.1/` 目录。仅删除文件不会撤销系统补丁。

## 日志与失败处理

日志在 Kindle 用户盘根目录：`cloudclosure-kpw5-5.18.1.log`，设备内路径为
`/mnt/us/cloudclosure-kpw5-5.18.1.log`。若屏幕提示一闪而过，可重新连接 USB 查看日志末尾。

- `Success; restart Kindle to activate the change`：本次操作成功，手动重启。
- `Already in requested state`：已经是目标状态，无需重复写入。
- `unsupported firmware build`：构建不匹配，未写入。
- `KPPMainApp differs from the supported file`：文件与已验证版本不一致，未写入；
  若使用了其他修改 KPPMainApp 的插件，先通过它自己的恢复功能还原。
- `could not mount root read-write`：未能取得系统写入条件，补丁未写入。
- `could not restore read-only root`：不能按成功处理；补丁可能已写入。
  保留日志，通过 root 终端或 SSH 执行 `mntroot ro` 恢复只读，并检查实际状态。

若图书馆没有出现两个 Scriptlet，先核对文件位置和 `.sh` 扩展名，并确认 Véra 的
Scriptlet 功能本身正常。不要删除脚本中的版本或文件校验来强行运行。

## 修改范围与验证

补丁只屏蔽图书馆的“云端不可用 / 您必须注册 Kindle 方可查看和下载云端内容”弹窗。
它不会注册设备、恢复 Amazon 云端服务，也不会修改 OTA 程序。脚本不会自动重启。

本包直接使用同版本 KUAL 包的 `patch.sh`，两种入口共享同一补丁状态，可以互相恢复。
写入前校验完整固件构建及目标文件 SHA-256，先在目标目录准备、验证完整临时文件，再
原子替换；恢复后与官方固件中的文件逐字节相同。

本地验证覆盖通过两个 Scriptlet 入口执行应用、恢复、重复执行及失败处理。
尚未完成 Véra + KPW5 5.18.1 真机验收，图书馆显示、设备挂载和实际弹窗效果需在设备上确认。
