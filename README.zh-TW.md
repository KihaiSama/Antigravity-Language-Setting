# Antigravity 介面語言切換

[简体中文](README.md) · 繁體中文 · [日本語](README.ja.md) · [English](README.en.md)

適用於 Windows 版 Google Antigravity 的介面語言補丁。支援簡體中文、繁體中文、日本語，以及還原原版 English。

## 相容版本

| 項目 | 需求 |
| --- | --- |
| Antigravity | **2.31.2 · Windows x64** |
| Electron | **44.9.1** |
| 語言伺服器組建 | **CL 1019359392** |
| 指令碼執行環境 | **Node.js 24 或更新版本** |

指令碼以安裝檔案的 SHA-256 識別此組建。切換及還原皆可離線完成。

## 切換與還原

1. 從系統匣結束 Antigravity。
2. 解壓縮下載的檔案，將指令碼與語言表保留在同一個資料夾，再按兩下 `Switch-Antigravity-Language.cmd`。
3. 輸入 **1** 切換簡體中文、**2** 切換繁體中文、**3** 切換日本語，或 **4** 還原原版英文。按 Enter 執行。
4. 出現成功訊息後，重新開啟 Antigravity。

更新同一組建的語言包時，請先結束 Antigravity，再用新版指令碼重新選取目前的語言。

## 命令列用法

在檔案所在的資料夾開啟 PowerShell。第一行檢查目前狀態，第二行切換至繁體中文，第三行示範如何為自訂安裝目錄還原英文。

```powershell
.\Switch-Antigravity-Language.cmd status
.\Switch-Antigravity-Language.cmd zh-TW
.\Switch-Antigravity-Language.cmd en --install-dir "C:\Apps\Antigravity"
```

語言參數為 `zh-CN`、`zh-TW`、`ja`、`en`。`--install-dir` 指向包含 `Antigravity.exe` 的資料夾。

## 修改範圍與備份

- `resources/bin/language_server.exe` 內嵌 ZIP 的 `main.js` 提供主介面文字。`resources/app.asar` 提供桌面選單、對話框和首次啟動精靈。
- 譯文及替換位置儲存在 `AntigravityTranslations.json`。補丁保留模型名稱、專案名稱、對話標題和本文，以及已新增技能的名稱、描述和檔案內容。點選首頁建議後仍會填入原始提示詞。
- 首次切換時，指令碼會在安裝目錄下的 `resources/bin/.antigravity-language-2.31.2/` 儲存原始資源及補丁記錄。請保留此資料夾，以便切換或還原。
- 還原英文時，指令碼會確認兩個還原後檔案的 SHA-256 都與此組建的原始檔案一致。

## 涵蓋範圍與驗證

翻譯涵蓋主介面導覽、設定、搜尋和選擇器，以及部分原生選單與對話框。動態服務內容、第三方介面和未收錄的文字仍可能顯示英文。

簡體中文、繁體中文、日本語切換，以及逐位元組還原英文，均已在安裝副本上驗證。登入後的介面尚未逐頁實測。

## 疑難排解

- 如果顯示檔案正在使用中，請確認已從系統匣結束 Antigravity，再試一次。
- 如果找不到安裝資料夾，請用 `--install-dir` 指定實際位置，並確認目前使用者具備寫入權限。
- 如果組建或雜湊值不符，請先核對 Antigravity 版本和組建編號。指令碼會停止寫入。
