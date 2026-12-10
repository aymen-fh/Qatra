# Farmer app (Flutter), Phase 4

Stack: Flutter 3.38, Riverpod, dio (refresh interceptor, optional cert pinning), go_router, flutter_secure_storage, fl_chart, web_socket_channel, gen-l10n (ar default, en). Arabic first, RTL, Western digits, Tripoli time.

## Layout
`lib/core` (api client, storage/cache, live WS, formatting, theme, shared widgets) · `lib/features/{auth,farms,zones,irrigation,alerts,more}` · `lib/l10n/*.arb` (run `flutter gen-l10n` after editing).

## Run
```bash
cd mobile && flutter pub get
flutter run --dart-define=API_BASE=http://10.0.2.2:8000/api/v1 [--dart-define=PINNED_SHA256=<hex>]
flutter test && flutter analyze
flutter build web --no-web-resources-cdn   # then serve build/web (add its origin to CORS_ORIGINS)
```
Only `farmer` accounts can sign in; admin/super_admin are rejected in the app and by the farmer API.

## What is real / mock
- Real: all REST calls, WS live updates, command queue to the edge, offline read cache, tests (23 Flutter, 12 farmer backend, 3 edge command tests).
- Mock/stub: FCM push (no Firebase files), no real gateway or Postgres here, not run on a physical device or emulator (web build only).
