import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Refresh token lives only in secure storage (Keychain / Keystore). The access token is kept in memory by [AuthSession].
class TokenStore {
  TokenStore([FlutterSecureStorage? s]) : _s = s ?? const FlutterSecureStorage();
  final FlutterSecureStorage _s;
  static const _k = 'qatra_refresh_token';

  Future<String?> readRefresh() => _s.read(key: _k);
  Future<void> writeRefresh(String v) => _s.write(key: _k, value: v);
  Future<void> clear() => _s.delete(key: _k);
}
