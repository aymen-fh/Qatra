/// Push notifications (FCM). Firebase is used ONLY for push (CLAUDE.md). The Flutter side needs `google-services.json` / `GoogleService-Info.plist`
/// from the owner's Firebase project, which this repository does not contain, so this is a documented stub: the app registers whatever token a
/// [PushService] returns with `POST /push-tokens` and removes it on logout. Plug `firebase_messaging` in behind this interface (see docs/mobile.md).
abstract class PushService {
  /// Returns the device token and platform ('android' | 'ios' | 'web'), or null when push is not available.
  Future<(String token, String platform)?> token();
}

class NoopPushService implements PushService {
  @override
  Future<(String, String)?> token() async => null;
}
