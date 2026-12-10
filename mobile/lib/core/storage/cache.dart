import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

/// Last-known-data cache so the app is useful offline (spec: "offline cache of last data").
/// Stores raw JSON per key; callers decide what to cache. Cleared on logout so another user never sees it.
class JsonCache {
  JsonCache(this._p);
  final SharedPreferences _p;
  static const _prefix = 'cache.';

  Object? read(String key) {
    final s = _p.getString('$_prefix$key');
    if (s == null) return null;
    try {
      return jsonDecode(s);
    } catch (_) {
      return null;
    }
  }

  Future<void> write(String key, Object? value) => _p.setString('$_prefix$key', jsonEncode(value));

  Future<void> clear() async {
    for (final k in _p.getKeys().where((k) => k.startsWith(_prefix)).toList()) {
      await _p.remove(k);
    }
  }
}
