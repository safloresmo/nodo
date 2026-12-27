#!/usr/bin/env bash
# Compila la app de Android, la instala en el emulador o teléfono conectado y comprueba que abre la pantalla de Nodo.
# Uso: apps/movil/probar.sh   (con un emulador ya encendido: emulator -avd <nombre> -no-window)
set -euo pipefail
cd "$(dirname "$0")"
export ANDROID_HOME=${ANDROID_HOME:-$HOME/Android/Sdk}
adb=$ANDROID_HOME/platform-tools/adb
npx cap sync android >/dev/null
(cd android && ./gradlew -q assembleDebug)
"$adb" install -r android/app/build/outputs/apk/debug/app-debug.apk >/dev/null
"$adb" shell am force-stop com.safloresmo.nodo
"$adb" shell am start -W -n com.safloresmo.nodo/.MainActivity >/dev/null
for _ in $(seq 30); do
  if "$adb" exec-out uiautomator dump /dev/tty 2>/dev/null | grep -qE 'text="(Entrar|Inicio)"'; then echo "la app abre Nodo"; exit 0; fi
  sleep 2
done
echo "la app no mostró Nodo en 60 s" >&2
exit 1
