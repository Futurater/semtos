#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export JAVA_HOME="${JAVA_HOME:-$PWD/build/tools/amazon-corretto-17.jdk/Contents/Home}"
export PATH="$JAVA_HOME/bin:$PATH"
tools="${ANDROID_HOME:-$PWD/build/tools}/build-tools/35.0.0"
platform="${ANDROID_HOME:-$PWD/build/tools}/platforms/android-35/android.jar"
if [[ -z "${ANDROID_HOME:-}" ]]; then
  tools="$PWD/build/tools/android-15"
  platform="$PWD/build/tools/android-35/android.jar"
fi
mkdir -p build
out=$(mktemp -d "$PWD/build/apk.XXXXXX")
mkdir "$out/classes"
cp -R android/assets "$out/assets"
cat hooks/approach.cjs android/assets/app.js > "$out/assets/app.js"
cp public/maps/NOTICE.txt "$out/assets/"
printf 'const mapData=' > "$out/assets/map.js"
cat public/maps/bengaluru.geojson >> "$out/assets/map.js"
node -e 'const url=process.env.SEMTOS_RELAY||""; if(url && new URL(url).origin !== url || url && !url.startsWith("https://")) throw Error("Use HTTPS origin without trailing slash"); process.stdout.write(url)' > "$out/assets/origin"
# A phone providing a hotspot may not receive multicast DNS.
if [[ -n "${SEMTOS_LAN_IP:-}" && -z "${SEMTOS_RELAY:-}" ]]; then
  node -e 'const ip=process.env.SEMTOS_LAN_IP; if(require("net").isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(ip)) process.stdout.write("\nhttp://"+ip+":8787"); else throw Error("Expected private IPv4 address")' >> "$out/assets/origin"
fi
printf "const roads=" > "$out/assets/route.js"
cat hooks/corridor-paths.json >> "$out/assets/route.js"
"$tools/aapt2" compile --dir android/res -o "$out/res.zip"
"$tools/aapt2" link -I "$platform" --manifest android/AndroidManifest.xml -A "$out/assets" -o "$out/base.apk" "$out/res.zip"
javac --release 8 -classpath "$platform" -d "$out/classes" android/MainActivity.java
"$tools/d8" --lib "$platform" --min-api 26 --output "$out" "$out"/classes/app/semtos/drive/*.class
(cd "$out" && zip -q base.apk classes.dex)
"$tools/zipalign" -f 4 "$out/base.apk" "$out/aligned.apk"
if [[ ! -f build/debug.jks ]]; then
  keytool -genkeypair -keystore build/debug.jks -storepass android -keypass android -alias debug -keyalg RSA -validity 3650 -dname "CN=SEMTOS Debug"
fi
"$tools/apksigner" sign --ks build/debug.jks --ks-pass pass:android --out build/SEMTOS.apk "$out/aligned.apk"
"$tools/apksigner" verify --verbose build/SEMTOS.apk
