import 'dart:async';
import 'dart:convert';
import 'dart:io' show HttpClient, X509Certificate;

import 'package:crypto/crypto.dart' as crypto;
import 'package:dio/dio.dart';
import 'package:dio/io.dart';
import 'package:flutter/foundation.dart' show kIsWeb;

import '../config.dart';
import '../storage/token_store.dart';

/// Holds the in-memory access token and performs the refresh-token rotation (spec: refresh rotated on every use, 7 days).
/// Concurrent 401s share one refresh call. When the refresh fails the session is over and [onSessionLost] fires.
class AuthSession {
  AuthSession(this._store, this._dio);
  final TokenStore _store;
  final Dio _dio; // plain client, no interceptors (the refresh call must not recurse)
  String? accessToken;
  Future<bool>? _refreshing;
  void Function()? onSessionLost;

  Future<void> setTokens(String access, String refresh) async {
    accessToken = access;
    await _store.writeRefresh(refresh);
  }

  Future<void> clear() async {
    accessToken = null;
    await _store.clear();
  }

  Future<bool> refresh() => _refreshing ??= _doRefresh().whenComplete(() => _refreshing = null);

  Future<bool> _doRefresh() async {
    final rt = await _store.readRefresh();
    if (rt == null) return false;
    try {
      final r = await _dio.post('/auth/refresh', data: {'refresh_token': rt});
      await setTokens(r.data['access_token'] as String, r.data['refresh_token'] as String);
      return true;
    } on DioException catch (e) {
      // Only an explicit rejection ends the session. A network blip must not log the farmer out.
      final s = e.response?.statusCode;
      if (s == 401 || s == 403) {
        await clear();
        onSessionLost?.call();
      }
      return false;
    }
  }
}

Dio buildPlainDio() {
  final d = Dio(BaseOptions(baseUrl: AppConfig.apiV1, connectTimeout: const Duration(seconds: 10), receiveTimeout: const Duration(seconds: 20),
      headers: {'Content-Type': 'application/json'}));
  _pin(d);
  return d;
}

/// Certificate pinning: when PINNED_SHA256 is set only a server certificate with that SHA-256 is accepted.
void _pin(Dio d) {
  if (kIsWeb || AppConfig.pinnedSha256.isEmpty) return;
  (d.httpClientAdapter as IOHttpClientAdapter).createHttpClient = () {
    final c = HttpClient();
    c.badCertificateCallback = (X509Certificate cert, String host, int port) => false;
    return c;
  };
  (d.httpClientAdapter as IOHttpClientAdapter).validateCertificate = (cert, host, port) {
    if (cert == null) return false;
    return crypto.sha256.convert(cert.der).toString() == AppConfig.pinnedSha256.toLowerCase();
  };
}

Dio buildApiDio(AuthSession session) {
  final dio = buildPlainDio();
  dio.interceptors.add(InterceptorsWrapper(
    onRequest: (o, h) {
      final t = session.accessToken;
      if (t != null) o.headers['Authorization'] = 'Bearer $t';
      h.next(o);
    },
    onError: (e, h) async {
      final req = e.requestOptions;
      final isAuthCall = req.path.startsWith('/auth/login') || req.path.startsWith('/auth/refresh');
      if (e.response?.statusCode == 401 && !isAuthCall && req.extra['retried'] != true) {
        if (await session.refresh()) {
          req.extra['retried'] = true;
          req.headers['Authorization'] = 'Bearer ${session.accessToken}';
          try {
            return h.resolve(await dio.fetch(req));
          } on DioException catch (e2) {
            return h.next(e2);
          }
        }
      }
      h.next(e);
    },
  ));
  return dio;
}

String prettyJson(Object? o) => const JsonEncoder.withIndent(' ').convert(o);
