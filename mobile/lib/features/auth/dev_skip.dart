/// TEMPORARY "skip sign-in" button, for trying the app during development only. It is compiled in ONLY when the build passes
/// `--dart-define=DEV_SKIP_LOGIN=true` together with a local demo account (DEV_LOGIN_PHONE / DEV_LOGIN_PASSWORD); a normal build has
/// no button and no credentials. It still signs in for real (the backend checks the password) — it only saves typing.
/// Remove this file and its use in login_screen.dart before the final release (see docs/ASSUMPTIONS.md #66).
class DevSkip {
  static const enabled = bool.fromEnvironment('DEV_SKIP_LOGIN') && phone != '' && password != '';
  static const phone = String.fromEnvironment('DEV_LOGIN_PHONE');
  static const password = String.fromEnvironment('DEV_LOGIN_PASSWORD');
}
