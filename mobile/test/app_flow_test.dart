import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:qatra/core/api/api_client.dart';
import 'package:qatra/core/live.dart';
import 'package:qatra/core/providers.dart';
import 'package:qatra/features/farms/providers.dart';
import 'package:qatra/main.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support.dart';

class FakeLive extends LiveService {
  FakeLive(super.session);
  @override
  void start() {}
  @override
  void setChannels(Set<String> channels) {}
  @override
  void stop() {}
}

Map<String, dynamic> zone({String id = 'z1', String name = 'طماطم 1', String decision = 'within_hours', double soil = 63}) => {
      'id': id, 'farm_id': 'f1', 'name': name, 'mode': 'auto', 'status': 'ok', 'area_m2': 1200, 'soil_type': 'medium', 'irrigation_method': 'drip',
      'moisture_target': 90, 'flow_rate_lpm': 5.0, 'max_runtime_min': 60, 'crop': {'id': 'c', 'code': 'tomato', 'name_ar': 'طماطم', 'name_en': 'Tomato'},
      'theta_crit': 60.0, 'valve_state': 'closed', 'irrigation': null,
      'latest': {'soil_moisture_pct': soil, 'air_temp_c': 27.0, 'air_humidity_pct': 48.0, 'updated_at': DateTime.now().toUtc().toIso8601String()},
      'decision': {'decision': decision, 'hours_to_threshold': 3.4, 'theta_now': soil, 'theta_crit': 60.0, 'recommended_volume_l': 120, 'recommended_duration_min': 24, 'confidence': 0.8, 'used_fallback': false},
    };

Future<(FakeAdapter, ProviderContainer)> boot(WidgetTester tester, {String role = 'farmer', Map<String, Handler> extra = const {}, bool signedIn = false}) async {
  SharedPreferences.setMockInitialValues({'lang': 'ar'});
  final prefs = await SharedPreferences.getInstance();
  final store = MemoryTokenStore();
  if (signedIn) store.token = 'rt-0';
  final plain = Dio(BaseOptions(baseUrl: 'http://x/api/v1'))
    ..httpClientAdapter = FakeAdapter({'POST /auth/refresh': (o) => jsonResponse({'access_token': 'at', 'refresh_token': 'rt-1'})});
  final session = AuthSession(store, plain);
  final adapter = FakeAdapter({
    'POST /auth/login': (o) {
      final b = o.data as Map;
      return b['password'] == 'good-pass-1' ? jsonResponse({'access_token': 'at', 'refresh_token': 'rt-1'}) : jsonResponse({'detail': 'invalid_credentials'}, 401);
    },
    'GET /auth/me': (o) => jsonResponse({'id': 'u1', 'full_name': 'الوجدي أحمد', 'email': 'farmer@example.com', 'role': role, 'mfa_enabled': false}),
    'GET /farms': (o) => jsonResponse([{'id': 'f1', 'name': 'مزرعة النور', 'location_text': 'طرابلس', 'area_m2': 5000}]),
    'GET /farms/f1/zones': (o) => jsonResponse([zone(), zone(id: 'z2', name: 'بطاطا', decision: 'immediate', soil: 51)]),
    'GET /notifications': (o) => jsonResponse({'items': [], 'unread': 0}),
    'GET /farms/f1/alerts': (o) => jsonResponse([]),
    ...extra,
  });
  final dio = buildPlainDio()..httpClientAdapter = adapter;
  dio.interceptors.clear();
  final container = ProviderContainer(overrides: [
    sharedPrefsProvider.overrideWithValue(prefs),
    tokenStoreProvider.overrideWithValue(store),
    authSessionProvider.overrideWithValue(session),
    dioProvider.overrideWithValue(dio),
    liveProvider.overrideWithValue(FakeLive(session)),
  ]);
  _current = container;
  tester.view.physicalSize = const Size(900, 4000);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(UncontrolledProviderScope(container: container, child: const QatraApp()));
  return (adapter, container);
}

Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
}

ProviderContainer? _current;

void appTest(String name, Future<void> Function(WidgetTester) body) {
  testWidgets(name, (tester) async {
    await body(tester);
    await tester.pumpWidget(const SizedBox());
    _current?.dispose();
    _current = null;
    await tester.pump();
  });
}

void main() {
  appTest('login validates input, shows a generic Arabic error, then opens the home screen', (tester) async {
    await boot(tester);
    await settle(tester);
    expect(find.text('مرحباً بعودتك'), findsOneWidget);

    await tester.tap(find.text('تسجيل الدخول').last);
    await settle(tester);
    expect(find.text('أدخل بريداً إلكترونياً صحيحاً'), findsOneWidget);
    expect(find.text('كلمة المرور مطلوبة'), findsOneWidget);

    await tester.enterText(find.byType(TextFormField).at(0), 'farmer@example.com');
    await tester.enterText(find.byType(TextFormField).at(1), 'wrong-pass');
    await tester.tap(find.text('تسجيل الدخول').last);
    await settle(tester);
    expect(find.text('البريد الإلكتروني أو كلمة المرور غير صحيحة.'), findsOneWidget);

    await tester.enterText(find.byType(TextFormField).at(1), 'good-pass-1');
    await tester.tap(find.text('تسجيل الدخول').last);
    await settle(tester);
    expect(find.textContaining('مرحباً، الوجدي'), findsOneWidget);
    expect(find.text('مزرعة النور'), findsOneWidget);
  });

  appTest('only farmers may use the app: an admin account is rejected', (tester) async {
    await boot(tester, role: 'admin');
    await settle(tester);
    await tester.enterText(find.byType(TextFormField).at(0), 'admin@example.com');
    await tester.enterText(find.byType(TextFormField).at(1), 'good-pass-1');
    await tester.tap(find.text('تسجيل الدخول').last);
    await settle(tester);
    expect(find.text('ليس لديك صلاحية لهذا الإجراء.'), findsOneWidget);
    expect(find.text('مرحباً بعودتك'), findsOneWidget);
  });

  appTest('a stored session opens the home screen with zone cards and AI decision badges', (tester) async {
    await boot(tester, signedIn: true);
    await settle(tester);
    expect(find.text('طماطم 1'), findsWidgets);
    expect(find.text('تحتاج ري فوري'), findsWidgets); // potato: immediate (also the top recommendation)
    expect(find.textContaining('تحتاج ري خلال 3 ساعات'), findsWidgets);
    expect(find.text('51%'), findsWidgets);
  });

  appTest('manual irrigation needs confirmation and sends confirm=true with the chosen duration', (tester) async {
    Map? sent;
    final (adapter, _) = await boot(tester, signedIn: true, extra: {
      'POST /zones/z2/irrigate': (o) {
        sent = o.data as Map;
        return jsonResponse({'command_id': 'c1', 'event_id': 'e1', 'status': 'queued', 'duration_min': 24}, 202);
      },
    });
    await settle(tester);
    await tester.tap(find.text('بدء الري').first); // the recommendation card is for the most urgent zone (potato)
    await settle(tester);
    expect(find.text('بدء الري؟'), findsOneWidget);
    expect(adapter.calls.where((c) => c.path.endsWith('/irrigate')), isEmpty, reason: 'opening the sheet must not send anything');
    await tester.tap(find.text('تأكيد'));
    await settle(tester);
    expect(sent, {'duration_min': 24.0, 'confirm': true});
    expect(find.text('تم إرسال أمر الري'), findsOneWidget);
  });

  appTest('a rejected irrigation command shows the reason in Arabic and keeps the sheet open', (tester) async {
    await boot(tester, signedIn: true, extra: {'POST /zones/z2/irrigate': (o) => jsonResponse({'detail': 'already_irrigating'}, 409)});
    await settle(tester);
    await tester.tap(find.text('بدء الري').first);
    await settle(tester);
    await tester.tap(find.text('تأكيد'));
    await settle(tester);
    expect(find.text('الري جارٍ بالفعل في هذه المنطقة.'), findsOneWidget);
    expect(find.text('بدء الري؟'), findsOneWidget);
  });

  appTest('offline start shows cached data and the offline banner', (tester) async {
    SharedPreferences.setMockInitialValues({'lang': 'ar'});
    final (adapter, container) = await boot(tester, signedIn: true);
    await settle(tester);
    expect(find.text('طماطم 1'), findsWidgets);
    // network goes away: the next refresh must keep the screen and flip the banner on
    adapter.routes['GET /farms/f1/zones'] = (o) => throw DioException(requestOptions: o, type: DioExceptionType.connectionError);
    container.read(zonesProvider('f1').notifier).refresh();
    await settle(tester);
    expect(find.text('أنت غير متصل. تُعرض آخر بيانات محفوظة.'), findsOneWidget);
    expect(find.text('طماطم 1'), findsWidgets);
  });
}
