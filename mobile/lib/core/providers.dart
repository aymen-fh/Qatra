import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../features/farms/api.dart';
import 'api/api_client.dart';
import 'live.dart';
import 'storage/cache.dart';
import 'storage/token_store.dart';

final sharedPrefsProvider = Provider<SharedPreferences>((_) => throw UnimplementedError('override in main()'));
final tokenStoreProvider = Provider<TokenStore>((_) => TokenStore());
final cacheProvider = Provider<JsonCache>((ref) => JsonCache(ref.watch(sharedPrefsProvider)));

final authSessionProvider = Provider<AuthSession>((ref) => AuthSession(ref.watch(tokenStoreProvider), buildPlainDio()));
final dioProvider = Provider<Dio>((ref) => buildApiDio(ref.watch(authSessionProvider)));
final apiProvider = Provider<QatraApi>((ref) => QatraApi(ref.watch(dioProvider)));

final liveProvider = Provider<LiveService>((ref) {
  final s = LiveService(ref.watch(authSessionProvider));
  ref.onDispose(s.stop);
  return s;
});

/// Live events as a stream; widgets/notifiers that care filter by `channel`/`type`.
final liveEventsProvider = StreamProvider<Map<String, dynamic>>((ref) => ref.watch(liveProvider).events);
final liveConnectedProvider = StreamProvider<bool>((ref) async* {
  final live = ref.watch(liveProvider);
  yield live.isConnected;
  yield* live.connection;
});

/// Language and theme are remembered on the device. Arabic is the default (spec: Arabic first).
class LocaleNotifier extends Notifier<Locale> {
  @override
  Locale build() => Locale(ref.read(sharedPrefsProvider).getString('lang') ?? 'ar');
  void set(String code) {
    state = Locale(code);
    ref.read(sharedPrefsProvider).setString('lang', code);
  }
}

final localeProvider = NotifierProvider<LocaleNotifier, Locale>(LocaleNotifier.new);

class ThemeNotifier extends Notifier<ThemeMode> {
  @override
  ThemeMode build() => switch (ref.read(sharedPrefsProvider).getString('theme')) {
        'dark' => ThemeMode.dark,
        'light' => ThemeMode.light,
        _ => ThemeMode.system,
      };
  void set(ThemeMode m) {
    state = m;
    ref.read(sharedPrefsProvider).setString('theme', m.name);
  }
}

final themeProvider = NotifierProvider<ThemeNotifier, ThemeMode>(ThemeNotifier.new);
