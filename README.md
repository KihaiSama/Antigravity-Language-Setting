# Antigravity 界面语言切换

简体中文 · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [English](README.en.md)

适用于 Windows 版 Google Antigravity 的界面语言补丁。支持简体中文、繁體中文、日本語和恢复原版 English。

## 适用范围

| 项目 | 要求 |
| --- | --- |
| 深度适配的 Antigravity | **2.31.2 · Windows x64** |
| Electron | **44.9.1** |
| 语言服务器构建 | **CL 1019359392** |
| 脚本运行环境 | **Node.js 24 或更新版本** |

脚本通过安装资源的 SHA-256 识别深度适配构建。切换和回退可离线完成。

**版本或构建不匹配时，脚本会提示风险，然后自动尝试兼容模式。** 兼容模式只应用可匹配的界面文案和桌面模块，可能出现翻译缺失、界面显示异常或启动错误。脚本会报告匹配结果和跳过的资源。两处资源都无法匹配时，本次切换会停止。

兼容模式会跳过带数字签名的语言服务器和受 Electron ASAR 完整性校验保护的桌面资源。

## 切换与回退

1. 从系统托盘退出 Antigravity。
2. 解压下载的文件，保持脚本和语言表在同一文件夹内，然后双击 `Switch-Antigravity-Language.cmd`。
3. 输入 **1** 切换简体中文、**2** 切换繁體中文、**3** 切换日本語，或 **4** 恢复原版英文。按 Enter 执行。
4. 看到成功提示后，重新打开 Antigravity。

更新同一构建的语言包时，退出 Antigravity，再用新版脚本重选当前语言即可。

## 命令行用法

在文件所在目录打开 PowerShell。第一行检查当前状态，第二行切换到简体中文，第三行演示如何为自定义安装目录恢复英文。

```powershell
.\Switch-Antigravity-Language.cmd status
.\Switch-Antigravity-Language.cmd zh-CN
.\Switch-Antigravity-Language.cmd en --install-dir "C:\Apps\Antigravity"
```

命令行语言参数为 `zh-CN`、`zh-TW`、`ja`、`en`。`--install-dir` 指向包含 `Antigravity.exe` 的目录。

## 修改范围和备份

- `resources/bin/language_server.exe` 内嵌 ZIP 的 `main.js` 提供主界面文案。`resources/app.asar` 提供桌面菜单、对话框和首次启动向导。
- 译文及精确替换位置保存在 `AntigravityTranslations.json`。补丁保留模型名、项目名、会话标题与正文，以及已添加技能的名称、描述和文件内容。首页建议点击后仍填入原提示词。
- 首次切换会在安装目录下的 `resources/bin/.antigravity-language-2.31.2/` 保存原始资源和补丁记录。其他构建的原始资源保存在该目录的 `compat/` 子目录。请保留这些备份，以便继续切换或还原。
- 选择恢复英文时，脚本会按 SHA-256 校验并还原当前安装在打补丁前的资源。兼容模式下，恢复的是该构建自己的原始界面。

## 覆盖和验证

翻译覆盖主界面导航、设置、搜索和选择器，以及部分原生菜单与对话框。动态服务内容、第三方界面和未收录的文案仍可能显示英文。

简体中文、繁體中文、日本語切换和英文逐字节回退已在安装副本上验证。已登录界面尚未逐页实测。

## 遇到问题

- 如果提示文件被占用，请确认已从托盘退出 Antigravity，再重试。
- 如果安装目录检测失败，请使用 `--install-dir` 指定实际目录，并确认当前用户对该目录有写入权限。
- 运行 `status` 可查看检测到的 Antigravity 版本和两份资源的状态。兼容模式应用后若显示异常，请退出 Antigravity，再选择 **4** 恢复原始资源。
