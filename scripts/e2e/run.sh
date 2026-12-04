#!/usr/bin/env bash
# Lancé dans l'émulateur Android par GitHub Actions.
set -u
APK=android/app/build/outputs/apk/debug/app-debug.apk
adb wait-for-device
adb install -r -g "$APK"
adb logcat -c
adb shell am start -n com.lecteurmanga.app/.MainActivity
sleep 15
node scripts/e2e/test.mjs
STATUS=$?
mkdir -p e2e-out
adb logcat -d > e2e-out/logcat.txt
echo "===== PLANTAGES (logcat) ====="
grep -n -A40 "FATAL EXCEPTION\|AndroidRuntime: \|Render process\|onRenderProcessGone\|Fatal signal" e2e-out/logcat.txt | head -200 || true
echo "===== TRADUCTION / CAPACITOR (logcat) ====="
grep -iE "Translator|mlkit|Capacitor/Plugin|lecteurmanga" e2e-out/logcat.txt | tail -80 || true
exit $STATUS
