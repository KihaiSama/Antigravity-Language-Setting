# Antigravity Language Switcher

[简体中文](README.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · English

An interface language patch for Google Antigravity on Windows. Switch to Simplified Chinese, Traditional Chinese, or Japanese, or restore the original English.

## Supported builds

| Component | Requirement |
| --- | --- |
| Build-specific patch target | **Antigravity 2.31.2 · Windows x64** |
| Electron | **44.9.1** |
| Language server build | **CL 1019359392** |
| Runtime | **Node.js 24 or later** |

The script uses the SHA-256 hashes of the installed resources to identify this build and apply the build-specific patch. Switching languages and restoring the original resources work offline.

**If the version or build differs, the script warns you and automatically tries compatibility mode.** It translates matching interface strings and desktop modules. Some text may remain untranslated, and display problems or startup errors are possible. The script reports what it matched and skipped. If neither resource can be patched, the switch stops.

Compatibility mode skips signed language servers and desktop resources protected by Electron ASAR integrity validation.

## Switch or restore a language

1. Quit Antigravity from the Windows system tray.
2. Extract the download. Keep the scripts and translation data in the same folder, then double-click `Switch-Antigravity-Language.cmd`.
3. Press **1** for Simplified Chinese, **2** for Traditional Chinese, **3** for Japanese, or **4** to restore English. Press Enter to apply your choice.
4. Reopen Antigravity after the script reports success.

To update a language patch for the same build, quit Antigravity and reselect your current language in the newer script.

## Command-line usage

Open PowerShell in the folder containing the files. The first command checks the current state, the second switches to Japanese, and the third shows how to restore English for a custom installation path.

```powershell
.\Switch-Antigravity-Language.cmd status
.\Switch-Antigravity-Language.cmd ja
.\Switch-Antigravity-Language.cmd en --install-dir "C:\Apps\Antigravity"
```

The language arguments are `zh-CN`, `zh-TW`, `ja`, and `en`. Set `--install-dir` to the folder containing `Antigravity.exe`.

## Patched resources and backups

- The main interface text is in `main.js` inside the ZIP embedded in `resources/bin/language_server.exe`. Desktop menus, dialogs, and the first-run wizard are in `resources/app.asar`.
- `AntigravityTranslations.json` contains the translations and the exact replacement positions. The patch preserves model names, project names, conversation titles and messages, and the names, descriptions, and contents of added skills. Clicking a home-screen suggestion still inserts its original prompt.
- The first switch saves the original resources and patch records in `resources/bin/.antigravity-language-2.31.2/` under the installation directory. Originals from other builds are saved in its `compat/` subfolder. Keep these backups for language switching and restoration.
- The English restore option verifies the SHA-256 hashes and restores the resources from before the patch was applied to the current installation. In compatibility mode, this restores that build's original interface.

## Coverage and verification

The patch covers main navigation, settings, search and pickers, and some native menus and dialogs. Service-provided content, third-party interfaces, and text outside the translation table may still appear in English.

All three language switches and byte-for-byte English restoration were verified on an installation copy. Signed-in screens have yet to be verified individually.

## Troubleshooting

- If a file is in use, quit Antigravity from the system tray and try again.
- If installation detection fails, use `--install-dir` and check that your Windows account can write to that folder.
- Run `status` to see the detected Antigravity version and the state of both resources. If compatibility mode causes display problems, quit Antigravity and choose **4** to restore the original resources.
