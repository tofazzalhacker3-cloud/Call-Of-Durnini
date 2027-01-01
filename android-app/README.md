# Durniti Panel — Android app

Native Kotlin app (single `Activity` + `WebView`):

1. Opens <https://callofdurniti.com/> fullscreen in landscape.
2. After the game page finishes loading (+2s settle delay), injects the
   encoded panel loader (`PanelScript`), exactly like the bookmarklet.
3. The loader fetches the base64-encoded payload from GitHub, decodes it
   and runs it. The login gate (1 key / 1 device) appears first.

Launcher icon is generated from `panel/logo-source.jpg` in this repo.

## Build APK (GitHub Actions)

Push to `main` (or run **Build APK** manually from the Actions tab).
The workflow at `.github/workflows/build-apk.yml` builds
`app-debug.apk` and uploads it as a workflow artifact.

Local build: open this `android-app/` folder in Android Studio, or run
`./gradlew assembleDebug` (JDK 17 + Android SDK 35).
