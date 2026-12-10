import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:qatra/core/api/api_client.dart';
import 'package:qatra/core/api/api_exception.dart';
import 'package:qatra/core/format.dart';
import 'package:qatra/l10n/app_localizations_ar.dart';
import 'package:qatra/l10n/app_localizations_en.dart';

import 'support.dart';

void main() {
  group('formatting', () {
    test('Tripoli is UTC+2 whatever the device zone is', () {
      final t = DateTime.utc(2026, 7, 1, 22, 30); // 22:30 UTC = 00:30 next day in Tripoli
      expect(fmtTime(t), '00:30');
      expect(fmtYmd(t), '2026-07-02');
      expect(fmtDate(t, true), '2 يوليو');
      expect(fmtDate(t, false), '2 Jul');
    });

    test('numbers always use Western digits and thousands separators', () {
      expect(fmtNum(1234567), '1,234,567');
      expect(fmtNum(12.5, decimals: 1), '12.5');
      expect(fmtNum(12.0, decimals: 1), '12');
      expect(fmtNum(null), '—');
    });

    test('relative time', () {
      final now = DateTime(2026, 1, 1, 12);
      final t = AppLocalizationsAr();
      expect(ago(t, now.subtract(const Duration(seconds: 3)), now), 'الآن');
      expect(ago(t, now.subtract(const Duration(minutes: 5)), now), 'منذ 5 دقيقة');
      expect(ago(AppLocalizationsEn(), now.subtract(const Duration(hours: 2)), now), '2 h ago');
      expect(ago(t, null, now), 'لا توجد قراءات بعد');
    });

    test('ltr isolates a number run for bidi text', () => expect(ltr('50%'), '\u206650%\u2069'));
  });

  group('ApiException', () {
    DioException err(int status, Object? data) => DioException(requestOptions: RequestOptions(path: '/x'), response: Response(requestOptions: RequestOptions(path: '/x'), statusCode: status, data: data));

    test('maps backend detail codes to Arabic messages', () {
      final ar = AppLocalizationsAr();
      expect(ApiException.from(err(401, {'detail': 'invalid_credentials'})).message(ar), ar.errInvalidCredentials);
      expect(ApiException.from(err(409, {'detail': 'already_irrigating'})).message(ar), ar.errAlreadyIrrigating);
      expect(ApiException.from(err(422, {'detail': 'exceeds_max_runtime'})).message(ar), ar.errMaxRuntime);
      expect(ApiException.from(err(422, {'detail': {'error': 'weak_password', 'rules': []}})).code, 'weak_password');
      expect(ApiException.from(err(422, {'detail': []})).code, 'validation');
      expect(ApiException.from(err(500, 'oops')).message(ar), ar.errGeneric);
    });

    test('no response means network error', () {
      final e = ApiException.from(DioException(requestOptions: RequestOptions(path: '/x'), type: DioExceptionType.connectionError));
      expect(e.network, isTrue);
      expect(e.message(AppLocalizationsAr()), AppLocalizationsAr().errNetwork);
    });
  });

  group('token refresh interceptor', () {
    late MemoryTokenStore store;
    late AuthSession session;
    late Dio dio;
    late FakeAdapter adapter;
    var refreshCalls = 0;
    var lost = 0;

    void build({required bool refreshOk}) {
      refreshCalls = 0;
      lost = 0;
      store = MemoryTokenStore()..token = 'rt-1';
      final plain = Dio(BaseOptions(baseUrl: 'http://x/api/v1'));
      plain.httpClientAdapter = FakeAdapter({
        'POST /auth/refresh': (o) {
          refreshCalls++;
          return refreshOk ? jsonResponse({'access_token': 'at-2', 'refresh_token': 'rt-2'}) : jsonResponse({'detail': 'invalid_refresh_token'}, 401);
        },
      });
      session = AuthSession(store, plain)
        ..accessToken = 'at-1'
        ..onSessionLost = () => lost++;
      dio = buildApiDio(session);
      adapter = FakeAdapter({
        'GET /farms': (o) => o.headers['Authorization'] == 'Bearer at-2' ? jsonResponse([{'id': 'f'}]) : jsonResponse({'detail': 'invalid_token'}, 401),
      });
      dio.httpClientAdapter = adapter;
    }

    test('401 -> refresh once -> retry with the new token; refresh token is rotated', () async {
      build(refreshOk: true);
      final r = await dio.get('/farms');
      expect(r.statusCode, 200);
      expect(adapter.calls.length, 2);
      expect(store.token, 'rt-2');
      expect(session.accessToken, 'at-2');
    });

    test('parallel 401s share a single refresh call', () async {
      build(refreshOk: true);
      final rs = await Future.wait([dio.get('/farms'), dio.get('/farms'), dio.get('/farms')]);
      expect(rs.every((r) => r.statusCode == 200), isTrue);
      expect(refreshCalls, 1);
    });

    test('rejected refresh clears the session and reports it lost', () async {
      build(refreshOk: false);
      await expectLater(dio.get('/farms'), throwsA(isA<DioException>()));
      expect(store.token, isNull);
      expect(session.accessToken, isNull);
      expect(lost, 1);
    });

    test('login failures are never refreshed or retried', () async {
      build(refreshOk: true);
      dio.httpClientAdapter = FakeAdapter({'POST /auth/login': (o) => jsonResponse({'detail': 'invalid_credentials'}, 401)});
      await expectLater(dio.post('/auth/login', data: {}), throwsA(isA<DioException>()));
      expect(refreshCalls, 0);
    });
  });
}
