#!/usr/bin/env bash
# Lancé dans l'émulateur Android par GitHub Actions.
set -u
APK=android/app/build/outputs/apk/debug/app-debug.apk
adb wait-for-device
adb install -r -g "$APK"
adb logcat -c
# 127.0.0.1 (et non 10.0.2.2) : adresse de confiance, nécessaire à la copie hors connexion de l'interface.
adb reverse tcp:8080 tcp:8080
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
