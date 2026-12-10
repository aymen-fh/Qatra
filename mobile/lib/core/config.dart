/// Build-time configuration: `flutter run --dart-define=API_BASE=https://api.example.ly`.
/// Android emulator reaches the host machine at 10.0.2.2; iOS simulator and web use localhost.
class AppConfig {
  static const apiBase = String.fromEnvironment('API_BASE', defaultValue: 'http://localhost:8000');

  /// Optional certificate pinning (hex SHA-256 of the server certificate DER). Empty = off (development).
  static const pinnedSha256 = String.fromEnvironment('PINNED_SHA256');

  static String get apiV1 => '$apiBase/api/v1';
  static String get wsUrl => apiBase.replaceFirst(RegExp('^http'), 'ws');
}
