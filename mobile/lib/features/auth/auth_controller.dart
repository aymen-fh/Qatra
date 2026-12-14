
import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_exception.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/push.dart';
import '../farms/models.dart';

final pushServiceProvider = Provider<PushService>((_) => NoopPushService());

class AuthState {
  const AuthState({this.user, this.mfaToken});
  final UserProfile? user;
  final String? mfaToken; // set between the password step and the code step
  bool get authenticated => user != null;
}

/// Session lifecycle: restore from the secure refresh token at start, login (+ optional TOTP step), logout, and forced logout when the
/// refresh token is rejected. Only the `farmer` role may use this app (admins/security officers use the web dashboards).
class AuthController extends AsyncNotifier<AuthState> {
  static const _profileKey = 'profile';

  @override
  Future<AuthState> build() async {
    final session = ref.read(authSessionProvider);
    session.onSessionLost = () {
      ref.read(cacheProvider).clear();
      ref.read(liveProvider).stop();
      state = const AsyncData(AuthState());
    };
    final stored = await ref.read(tokenStoreProvider).readRefresh();
    if (stored == null) return const AuthState();
    final ok = await session.refresh();
    if (ok) {
      try {
        return await _enter(await ref.read(apiProvider).me());
      } on DioException catch (e) {
        if (ApiException.from(e).network) return _fromCache();
        return const AuthState();
      }
    }
    // refresh failed: either rejected (tokens already cleared) or the network is down -> keep working from cache in the second case
    return await ref.read(tokenStoreProvider).readRefresh() == null ? const AuthState() : _fromCache();
  }

  AuthState _fromCache() {
    final c = ref.read(cacheProvider).read(_profileKey);
    if (c is Map) {
      ref.read(liveProvider).start();
      return AuthState(user: UserProfile.fromJson(asMap(c)));
    }
    return const AuthState();
  }

  Future<AuthState> _enter(UserProfile u) async {
    if (u.role != 'farmer') {
      await ref.read(authSessionProvider).clear();
      throw ApiException(403, 'forbidden');
    }
    await ref.read(cacheProvider).write(_profileKey, {'id': u.id, 'full_name': u.fullName, 'email': u.email, 'phone': u.phone, 'role': u.role, 'mfa_enabled': u.mfaEnabled, 'preferred_lang': u.preferredLang});
    ref.read(liveProvider).start();
    _registerPush();
    return AuthState(user: u);
  }

  Future<void> _registerPush() async {
    try {
      final t = await ref.read(pushServiceProvider).token();
      if (t != null) await ref.read(apiProvider).registerPushToken(t.$1, t.$2);
    } catch (_) {/* push is best effort */}
  }

  /// Returns normally on success; throws [ApiException]. When the account has MFA the state carries `mfaToken` and the UI shows the code step.
  Future<void> login(String phone, String password) async {
    try {
      final r = await ref.read(dioProvider).post('/auth/login', data: {'phone': phone.trim(), 'password': password});
      await _complete(asMap(r.data));
    } catch (e) {
      throw ApiException.from(e);
    }
  }

  Future<void> verifyMfa(String code) async {
    final token = state.valueOrNull?.mfaToken;
    if (token == null) return;
    try {
      final r = await ref.read(dioProvider).post('/auth/mfa/verify', data: {'mfa_token': token, 'code': code.trim()});
      await _complete(asMap(r.data));
    } catch (e) {
      throw ApiException.from(e);
    }
  }

  Future<void> _complete(Map<String, dynamic> r) async {
    if (r['mfa_required'] == true) {
      if (r['mfa_setup_required'] == true) throw ApiException(403, 'forbidden'); // MFA enrolment is a web-dashboard flow
      state = AsyncData(AuthState(mfaToken: r['mfa_token'] as String?));
      return;
    }
    await ref.read(authSessionProvider).setTokens(r['access_token'] as String, r['refresh_token'] as String);
    state = AsyncData(await _enter(await ref.read(apiProvider).me()));
  }

  /// Farmer self sign-up with a phone number; signs in on success.
  Future<void> register({required String fullName, required String phone, required String password}) async {
    try {
      final r = await ref.read(dioProvider).post('/auth/register', data: {'full_name': fullName.trim(), 'phone': phone.trim(), 'password': password});
      await _complete(asMap(r.data));
    } catch (e) {
      throw ApiException.from(e);
    }
  }

  void cancelMfa() => state = const AsyncData(AuthState());

  Future<void> forgotPassword(String email) async {
    try {
      await ref.read(dioProvider).post('/auth/password/forgot', data: {'email': email.trim()});
    } catch (e) {
      throw ApiException.from(e);
    }
  }

  Future<void> logout({bool all = false}) async {
    try {
      final t = await ref.read(pushServiceProvider).token();
      if (t != null) await ref.read(apiProvider).removePushToken(t.$1, t.$2);
      await ref.read(apiProvider).logout(all: all);
    } catch (_) {/* local sign-out must always succeed */}
    ref.read(liveProvider).stop();
    await ref.read(authSessionProvider).clear();
    await ref.read(cacheProvider).clear();
    state = const AsyncData(AuthState());
  }
}

final authProvider = AsyncNotifierProvider<AuthController, AuthState>(AuthController.new);

