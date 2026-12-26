---
name: deploy
description: Build, install and open Voice Food Logger on a connected Android phone over USB.
---

Run from the project root. Stop on any failure and report the failing step. Never uninstall, clear app data, force a downgrade or grant permissions automatically.

1. Use adb from PATH or `$HOME/Library/Android/sdk/platform-tools/adb`. Run `adb devices -l`. Select the single authorised USB phone in `device` state, not an emulator. If ambiguous, ask which device to use. If none is available, ask the user to connect, unlock and authorise USB debugging. Use the selected serial with `-s` for every device command.
2. Check `adb -s "$serial" shell getprop ro.build.version.sdk` against the app module's minSdk (currently 36). Stop if unsupported.
3. Build with `./gradlew :app:assembleDebug`. If Java is unavailable on macOS, prefix the command with `JAVA_HOME=/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home` when that JDK exists. Do not change global settings.
4. Run `adb -s "$serial" install -r app/build/outputs/apk/debug/app-debug.apk`. Require Success. If signatures conflict, report the conflict without uninstalling.
5. Run `adb -s "$serial" shell am start -W -n com.example.voice_food_logger/.MainActivity`. Check for `Status: ok` and no launch errors. Report device model, build, installation and launch results. Do not submit a food log.
