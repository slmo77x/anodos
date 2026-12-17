# Android builds

Generate the Android tree from the repository root with `corepack pnpm --filter @anodos/mobile prebuild:android` using the default app ID. Build from `apps/mobile/android`. On macOS or Linux run `./gradlew :app:assembleDebug`. Start Metro with `corepack pnpm --filter @anodos/mobile start` from the repository root.

On Windows, use PowerShell 7 and a recent Ninja with long path support. Replace the Ninja path below with your installation. The helper creates local junctions for generated JNI directories under the chosen scratch directory. Use a separate scratch directory per checkout.

```powershell
$root = (Resolve-Path ../../..).Path
$native = @('-I', "$root/scripts/windows-native-build.init.gradle",
  "-Danodos.ninja=C:/Tools/ninja.exe", "-Danodos.cxx.stagingDir=$root/.cxx/build")
./gradlew.bat @native generateCodegenArtifactsFromSchema :app:assembleDebug
```

For the standalone release, keep the default prebuild namespace. Set ANODOS_LIVING_DISTRIBUTION=1, EXPO_PUBLIC_LOCAL_ONLY=1, EXPO_NO_DOTENV=1, EAS_BUILD_PROFILE=production and NODE_ENV=production for Gradle. Leave EXPO_PUBLIC_API_URL and EXPO_PUBLIC_CF_API_BASE_URL unset.

```powershell
$release = "$root/scripts/android-living-release"
./gradlew.bat @native -I "$release/release.gradle" generateCodegenArtifactsFromSchema "-Danodos.distributionOverlayDir=$release" "-PreactNativeArchitectures=arm64-v8a,armeabi-v7a,x86_64" :app:assembleRelease
```

The overlay applies the distribution manifest, app ID suffix, version and notification rules. The release output is unsigned. Keep keys outside the checkout. An APK signed with another key cannot update the official application.
