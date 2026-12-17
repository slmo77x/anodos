<p align="center"><img src="apps/mobile/assets/living-spectrum/focus.png" width="96" alt="ANODOS"></p>

# ANODOS

[العربية](README.ar.md) · [Download Android 4.0.1](https://github.com/slmo77x/anodos/releases/tag/v4.0.1) · [Privacy](docs/privacy.html)

ANODOS helps Codeforces users decide what to practise next. Enter a public handle to see your recent activity, inspect the reasoning behind a recommendation and start a timed session. After the first sync, you can review saved results and train offline.

<p align="center">
<img src="docs/screens/home.png" width="30%" alt="Training dashboard">
<img src="docs/screens/coach.png" width="30%" alt="Practice feedback">
<img src="docs/screens/progress.png" width="30%" alt="Progress in Arabic">
</p>

*Screens from the app's web build using a demonstration profile.*

## Install

Download the universal APK and SHA256SUMS.txt from [Releases](https://github.com/slmo77x/anodos/releases). Compare the SHA-256 digest before installing. Android 7.0 or later is required on ARM64, ARMv7 or x86_64. Install updates over the existing app to retain local data. If Android rejects an update, keep the existing installation and contact support.

## Practice and privacy

- Explore problems by topic and difficulty, set goals, track streaks and compare results over time.
- Pause and resume sessions, keep notes, check solves after sync and rate problem difficulty.
- Use Arabic or English, light or dark themes, Android widgets and optional reminders.

The direct APK reads public activity from Codeforces. Requests send the requested handle to Codeforces. Saved history, feedback and personalisation stay on the device. An internet connection is needed to refresh data, open problem pages or submit solutions. Backups may contain private notes. Keep exports private and delete them separately when clearing local data. The optional API and admin console are separate from the standalone app.

## How recommendations work

[The engine](packages/ml/src/engine.ts) combines difficulty, topic history, prior attempts and feedback. [Local adaptation](packages/ml/src/adaptive.ts) reconstructs a profile from up to 2,000 recent eligible submissions. A compact [CatBoost predictor](packages/ml/src/global-runtime.ts) estimates whether a first attempt will lead to an accepted solution within 24 hours. The observation window must close before an outcome counts. Unattempted problems do not count as failures.

Personal adjustment requires at least 20 submissions and five settled problems in the relevant 200-point band. Sparse histories and retries retain the local ranking policy. Invalid predictions fall back to that policy. Feedback changes future ranking locally without retraining the bundled trees. A prediction does not establish educational benefit.

## Build from source

Use Node.js 24, pnpm 12.21.0 through Corepack, JDK 17 and Android Studio with SDK 37, Build Tools 37.0.0, NDK 27.1.12297006 and CMake 3.22.1. Set ANDROID_HOME and JAVA_HOME. Start a device or emulator.

```sh
git clone https://github.com/slmo77x/anodos.git
cd anodos
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
corepack pnpm test
corepack pnpm verify:mobile
corepack pnpm --filter @anodos/mobile prebuild:android
corepack pnpm --filter @anodos/mobile android
```

Development uses Android's debug key and a separate app ID. On Windows, use a short checkout path. See [Android build details](scripts/android-living-release/README.md) for native path handling and unsigned packaging.

The TypeScript workspace contains the Expo 58 / React Native 0.88 client in [apps/mobile](apps/mobile), [SQLite storage and sync](packages/local-core), [analytics](packages/analytics) and [training](packages/training). Optional services use Hono, Cloudflare Workers and D1. Provision your own bindings before deploying them. No cloud account is required for Android development.

## Credits and terms

Developed by [Suleiman Ammar Alothman](https://github.com/slmo77x) for **KALLIPOLIS** · [Support](mailto:kallipolis.support@gmail.com)

The bundled predictor uses [Daniel Volostnov's Codeforces submission dataset](https://huggingface.co/datasets/denkCF/UsersCodeforcesSubmissionsEnd2024/tree/94ac693b96ef3ad0e1e0070a38e0c97b98d92738) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). ANODOS filtered and grouped attempts, derived historical features, trained CatBoost and rounded leaf values. No raw training records are bundled. See [third-party notices](THIRD_PARTY_NOTICES.txt). ANODOS is independent of Codeforces.

No licence has been granted for the project source. Contact the developer for permission to reuse or redistribute it. Third-party terms apply separately.
