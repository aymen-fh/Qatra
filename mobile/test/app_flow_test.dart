import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:qatra/core/api/api_client.dart';
import 'package:qatra/core/floating_nav.dart';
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
      if (b['email'] != null || b['phone'] == null) return jsonResponse({'detail': 'validation'}, 422); // the app signs in by phone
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

Finder navIcon(IconData i) => find.descendant(of: find.byType(FloatingNavBar), matching: find.byIcon(i));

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
    expect(find.text('أدخل رقم هاتف صحيح (مثال: 0912345678)'), findsOneWidget);
    expect(find.text('كلمة المرور مطلوبة'), findsOneWidget);
    expect(find.byKey(const Key('dev-skip')), findsNothing, reason: 'the temporary skip button exists only in builds made with DEV_SKIP_LOGIN');

    await tester.enterText(find.byType(TextFormField).at(0), '0910000000');
    await tester.enterText(find.byType(TextFormField).at(1), 'wrong-pass');
    await tester.tap(find.text('تسجيل الدخول').last);
    await settle(tester);
    expect(find.text('رقم الهاتف أو كلمة المرور غير صحيحة.'), findsOneWidget);

    await tester.enterText(find.byType(TextFormField).at(1), 'good-pass-1');
    await tester.tap(find.text('تسجيل الدخول').last);
    await settle(tester);
    expect(find.textContaining('مرحباً، الوجدي'), findsOneWidget);
    expect(find.text('مزرعة النور'), findsOneWidget);
  });

  appTest('only farmers may use the app: an admin account is rejected', (tester) async {
    await boot(tester, role: 'admin');
    await settle(tester);
    await tester.enterText(find.byType(TextFormField).at(0), '0920000000');
    await tester.enterText(find.byType(TextFormField).at(1), 'good-pass-1');
    await tester.tap(find.text('تسجيل الدخول').last);
    await settle(tester);
    expect(find.text('ليس لديك صلاحية لهذا الإجراء.'), findsOneWidget);
    expect(find.text('مرحباً بعودتك'), findsOneWidget);
  });

  appTest('a stored session opens the home screen with the flow diagram and the top AI recommendation', (tester) async {
    await boot(tester, signedIn: true);
    await settle(tester);
    expect(find.text('مخطط التدفق'), findsOneWidget);
    expect(find.byKey(const ValueKey('valve-1')), findsOneWidget);
    expect(find.byKey(const ValueKey('valve-2')), findsOneWidget);
    expect(find.textContaining('صمام 1 · طماطم 1'), findsOneWidget);
    expect(find.text('إضافة مسار ري ومحصول'), findsOneWidget);
    expect(find.text('تحتاج ري فوري'), findsWidgets); // potato: immediate (the top recommendation)
  });

  appTest('flow diagram: valves toggle, several can be selected, and one confirmation starts them all together', (tester) async {
    final sent = <String>[];
    await boot(tester, signedIn: true, extra: {
      'POST /zones/z1/irrigate': (o) { sent.add('z1:${(o.data as Map)['duration_min']}'); return jsonResponse({'command_id': 'c1', 'event_id': 'e1', 'status': 'queued', 'duration_min': 15}, 202); },
      'POST /zones/z2/irrigate': (o) { sent.add('z2:${(o.data as Map)['duration_min']}'); return jsonResponse({'command_id': 'c2', 'event_id': 'e2', 'status': 'queued', 'duration_min': 15}, 202); },
    });
    await settle(tester);
    expect(find.textContaining('صمام 1 ·'), findsOneWidget);        // valve 1 starts selected: single-valve panel
    await tester.tap(find.byKey(const ValueKey('valve-2')));        // add valve 2 -> multi panel
    await settle(tester);
    expect(find.text('2 صمامات محددة'), findsOneWidget);
    await tester.tap(find.byKey(const Key('start-selected')));
    await settle(tester);
    expect(find.text('ري عدة صمامات معاً'), findsOneWidget);
    expect(find.textContaining('المضخة واحدة'), findsOneWidget, reason: 'the shared-pump caveat is shown');
    await tester.tap(find.text('تأكيد'));
    await settle(tester);
    expect(sent.toSet(), {'z1:15.0', 'z2:15.0'}, reason: 'one command per selected valve, same duration');
    expect(find.text('تم إرسال أمر الري لـ 2 صمامات'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('valve-1')));        // deselect valve 1 -> single panel for valve 2
    await settle(tester);
    expect(find.textContaining('صمام 2 ·'), findsOneWidget);
    await tester.tap(find.text('بدء الري'));
    await settle(tester);
    expect(find.text('بدء الري؟'), findsOneWidget);
  });

  appTest('home shows the one water tank (inside the flow diagram) with the sensor level', (tester) async {
    await boot(tester, signedIn: true, extra: {'GET /farms/f1/tank': (o) => jsonResponse({'level_pct': 62.4, 'raw': 1100, 'updated_at': DateTime.now().toUtc().toIso8601String(), 'status': 'ok'})});
    await settle(tester);
    expect(find.byKey(const Key('tank-drop')), findsOneWidget);
    expect(find.text('خزان المياه'), findsOneWidget);
    expect(find.text('62%'), findsOneWidget);
    expect(find.text('المستوى جيد'), findsOneWidget);
    await tester.tap(navIcon(Icons.water_drop_outlined));
    await settle(tester);
    expect(find.byKey(const Key('tank-drop')), findsNothing, reason: 'the tank lives on the home screen only');
  });

  appTest('tank without a sensor reading says so instead of showing a fake level', (tester) async {
    await boot(tester, signedIn: true);
    await settle(tester);
    expect(find.text('لا توجد قراءة بعد'), findsOneWidget);
  });

  appTest('sign up with a phone number: validates, then creates the account and opens home', (tester) async {
    Map? sent;
    await boot(tester, extra: {
      'POST /auth/register': (o) { sent = o.data as Map; return jsonResponse({'access_token': 'at', 'refresh_token': 'rt-1'}, 201); },
    });
    await settle(tester);
    await tester.tap(find.byKey(const Key('go-signup')));
    await settle(tester);
    expect(find.text('إنشاء حساب جديد'), findsOneWidget);
    await tester.tap(find.byKey(const Key('signup-submit')));
    await settle(tester);
    expect(find.text('أدخل اسمك'), findsOneWidget);
    expect(find.text('أدخل رقم هاتف صحيح (مثال: 0912345678)'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('full-name')), 'مزارع جديد');
    await tester.enterText(find.byKey(const Key('phone')), '091 234 5678');
    await tester.enterText(find.byKey(const Key('password')), 'weakpass');
    await tester.enterText(find.byKey(const Key('password2')), 'other');
    await tester.tap(find.byKey(const Key('signup-submit')));
    await settle(tester);
    expect(find.text('كلمة المرور ضعيفة: 10 أحرف على الأقل، وفيها حرف كبير وصغير ورقم'), findsOneWidget);
    expect(find.text('كلمتا المرور غير متطابقتين'), findsOneWidget);
    expect(sent, isNull);
    await tester.enterText(find.byKey(const Key('password')), 'Strong-Pass-123');
    await tester.enterText(find.byKey(const Key('password2')), 'Strong-Pass-123');
    await tester.tap(find.byKey(const Key('signup-submit')));
    await settle(tester);
    expect(sent, {'full_name': 'مزارع جديد', 'phone': '091 234 5678', 'password': 'Strong-Pass-123'});
    expect(find.textContaining('مرحباً، الوجدي'), findsOneWidget);
  });

  appTest('sign up with a number that already exists shows a clear message', (tester) async {
    await boot(tester, extra: {'POST /auth/register': (o) => jsonResponse({'detail': 'phone_exists'}, 409)});
    await settle(tester);
    await tester.tap(find.byKey(const Key('go-signup')));
    await settle(tester);
    await tester.enterText(find.byKey(const Key('full-name')), 'مزارع');
    await tester.enterText(find.byKey(const Key('phone')), '0912345678');
    await tester.enterText(find.byKey(const Key('password')), 'Strong-Pass-123');
    await tester.enterText(find.byKey(const Key('password2')), 'Strong-Pass-123');
    await tester.tap(find.byKey(const Key('signup-submit')));
    await settle(tester);
    expect(find.text('هذا الرقم مسجّل من قبل. سجّل الدخول بدلاً من ذلك.'), findsOneWidget);
  });

  appTest('top bar on every screen: bell (with unread count) opens notifications, the logo goes back home', (tester) async {
    await boot(tester, signedIn: true, extra: {
      'GET /notifications': (o) => jsonResponse({'items': [
        {'id': 'n1', 'title_ar': '⚠️ تربة طماطم 2 جافة', 'body_ar': 'رطوبة التربة 23%', 'data': {'kind': 'low_moisture'}, 'sent_at': DateTime.now().toUtc().toIso8601String(), 'read_at': null},
        {'id': 'n2', 'alert_id': 'a1', 'title_ar': '📡 جهاز قياس بطاطا لا يرسل', 'body_ar': 'لم تصل قراءات منذ 40 دقيقة.', 'data': {'kind': 'sensor_offline'}, 'sent_at': DateTime.now().toUtc().toIso8601String(), 'read_at': null},
      ], 'unread': 3}),
      'GET /farms/f1/alerts': (o) => jsonResponse([
        {'id': 'a1', 'kind': 'sensor_offline', 'message_ar': 'لم تصل قراءات منذ 40 دقيقة.', 'created_at': DateTime.now().toUtc().toIso8601String(), 'zone_id': null},
      ]),
    });
    await settle(tester);
    expect(find.byKey(const Key('bell')), findsOneWidget);
    expect(find.text('3'), findsOneWidget);
    expect(find.byIcon(Icons.notifications_none_rounded), findsNothing, reason: 'notifications are in the top bar only, not in the bottom bar');
    await tester.tap(navIcon(Icons.water_drop_outlined)); // another tab still has the bell and the logo
    await settle(tester);
    expect(find.byKey(const Key('bell')), findsOneWidget);
    expect(find.byKey(const Key('logo-home')), findsOneWidget);
    await tester.tap(find.byKey(const Key('bell')));
    await settle(tester);
    expect(find.text('⚠️ تربة طماطم 2 جافة'), findsOneWidget);
    expect(find.text('لم تصل قراءات منذ 40 دقيقة.'), findsOneWidget, reason: 'an alert that already has a notification is not listed twice');
    await tester.tap(find.byKey(const Key('logo-home')));
    await settle(tester);
    expect(find.text('مخطط التدفق'), findsOneWidget);
  });

  appTest('add zone: a crop out of season shows a red banner, then a warning dialog on save; "plant anyway" sends the zone', (tester) async {
    Map? created;
    final crops = [
      {'id': 'c1', 'code': 'tomato', 'name_ar': 'طماطم', 'name_en': 'Tomato', 'is_active': true},
      {'id': 'c2', 'code': 'wheat', 'name_ar': 'قمح', 'name_en': 'Wheat', 'is_active': false},
    ];
    await boot(tester, signedIn: true, extra: {
      'GET /crops': (o) => jsonResponse(crops),
      'GET /soil-types': (o) => jsonResponse([{'code': 'medium', 'name_ar': 'متوسطة', 'name_en': 'Medium'}]),
      'GET /crops/c1/planting-check': (o) => jsonResponse({'status': 'bad', 'suitable': false, 'message_ar': 'تنبيه: ديسمبر ليس وقتاً مناسباً لزراعة طماطم.'}),
      'POST /farms/f1/zones': (o) {
        created = o.data as Map;
        return jsonResponse(zone(id: 'z9', name: 'جديدة'), 201);
      },
    });
    await settle(tester);
    await tester.tap(find.byKey(const Key('add-path')));
    await settle(tester);
    await tester.tap(find.text('اختر المحصول'));
    await settle(tester);
    expect(find.text('غير مفعّل بعد — يفعّله المشرف'), findsOneWidget, reason: 'catalogue crops not enabled are listed but disabled');
    await tester.tap(find.text('قمح'));      // disabled: sheet stays open
    await settle(tester);
    expect(find.text('ابحث عن محصول'), findsOneWidget, reason: 'the picker is still open after tapping a disabled crop');
    await tester.tap(find.text('طماطم').last);
    await settle(tester);
    expect(find.byKey(const Key('season-banner')), findsOneWidget);
    expect(find.textContaining('ديسمبر ليس وقتاً مناسباً'), findsOneWidget);
    await tester.enterText(find.byType(TextFormField).at(0), 'قطعة جديدة');
    await tester.enterText(find.byType(TextFormField).at(1), '300');
    await tester.tap(find.text('حفظ'));
    await settle(tester);
    expect(find.text('وقت الزراعة غير مناسب'), findsOneWidget);
    expect(created, isNull, reason: 'nothing is sent before the farmer decides');
    await tester.tap(find.text('أزرع رغم ذلك'));
    await settle(tester);
    expect(created?['crop_id'], 'c1');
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
    await tester.tap(navIcon(Icons.water_drop_outlined)); // irrigation is controlled from the Irrigation tab only
    await settle(tester);
    await tester.tap(find.text('بدء الري').last); // second zone (potato)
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
    await tester.tap(navIcon(Icons.water_drop_outlined));
    await settle(tester);
    await tester.tap(find.text('بدء الري').last);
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
    expect(find.textContaining('طماطم 1'), findsWidgets);
    // network goes away: the next refresh must keep the screen and flip the banner on
    adapter.routes['GET /farms/f1/zones'] = (o) => throw DioException(requestOptions: o, type: DioExceptionType.connectionError);
    container.read(zonesProvider('f1').notifier).refresh();
    await settle(tester);
    expect(find.text('أنت غير متصل. تُعرض آخر بيانات محفوظة.'), findsOneWidget);
    expect(find.textContaining('طماطم 1'), findsWidgets);
  });

  appTest('irrigation is controlled from the flow diagram (selected valve only) and the Irrigation tab; zone details are status-only', (tester) async {
    await boot(tester, signedIn: true);
    await settle(tester);
    expect(find.text('بدء الري'), findsOneWidget, reason: 'home shows one control: the selected valve');
    await tester.tap(navIcon(Icons.water_drop_outlined));
    await settle(tester);
    expect(find.text('بدء الري'), findsNWidgets(2));
    expect(find.text('وضع الري'), findsNWidgets(2));
    await tester.tap(find.text('طماطم 1').first);          // zone details: status only, no start/stop/mode
    await settle(tester);
    expect(find.text('بدء الري'), findsNothing);
    expect(find.text('إيقاف الري'), findsNothing);
    expect(find.text('وضع الري'), findsNothing);
  });

  appTest('help sheet: explain -> ask -> answer, then still unclear -> contact the admin', (tester) async {
    var contacted = false;
    final note = {'id': 'n1', 'title_ar': 'قطرة', 'body_ar': 'حساس الرطوبة لا يرسل بيانات منذ 15 دقيقة.', 'created_at': DateTime.now().toUtc().toIso8601String(), 'read_at': null, 'data': {'kind': 'sensor_offline', 'zone_id': 'z1'}};
    await boot(tester, signedIn: true, extra: {
      'GET /notifications': (o) => jsonResponse({'items': [note], 'unread': 1}),
      'GET /notifications/n1/explain': (o) => jsonResponse({'what': 'جهاز القياس توقف عن الإرسال.', 'do': ['تأكد أن الجهاز مشغّل.'], 'kind': 'sensor_offline'}),
      'POST /notifications/n1/ask': (o) => jsonResponse((o.data as Map)['question'] == 'هل في خطر؟' ? {'answer': 'لا، ما فيه خطر.', 'source': 'guide', 'resolved': true} : {'answer': null, 'source': null, 'resolved': false}),
      'POST /notifications/n1/contact-admin': (o) { contacted = true; return jsonResponse({'sent': true}, 201); },
    });
    await settle(tester);
    await tester.tap(find.byKey(const Key('bell')));
    await settle(tester);
    await tester.tap(find.text('ما فهمت؟ اشرح لي'));
    await settle(tester);
    expect(find.text('جهاز القياس توقف عن الإرسال.'), findsOneWidget);
    expect(find.text('تأكد أن الجهاز مشغّل.'), findsOneWidget);
    await tester.tap(find.text('لسا ما فهمت'));
    await settle(tester);
    await tester.tap(find.text('هل في خطر؟'));
    await settle(tester);
    expect(find.text('لا، ما فيه خطر.'), findsOneWidget);
    await tester.tap(find.text('لسا ما فهمت'));
    await settle(tester);
    expect(find.text('تواصل مع المدير'), findsOneWidget);
    await tester.tap(find.text('تواصل مع المدير'));
    await settle(tester);
    expect(contacted, isTrue);
    expect(find.text('تم إبلاغ المدير، وسيتواصل معك قريباً.'), findsOneWidget);
  });

  appTest('help sheet: a question the helper cannot answer goes straight to contacting the admin', (tester) async {
    final note = {'id': 'n1', 'title_ar': 'قطرة', 'body_ar': 'نص', 'created_at': DateTime.now().toUtc().toIso8601String(), 'read_at': null, 'data': {'kind': 'security'}};
    await boot(tester, signedIn: true, extra: {
      'GET /notifications': (o) => jsonResponse({'items': [note], 'unread': 1}),
      'GET /notifications/n1/explain': (o) => jsonResponse({'what': 'محاولة دخول غريبة.', 'do': ['غيّر كلمة المرور.'], 'kind': 'security'}),
      'POST /notifications/n1/ask': (o) => jsonResponse({'answer': null, 'source': null, 'resolved': false}),
    });
    await settle(tester);
    await tester.tap(find.byKey(const Key('bell')));
    await settle(tester);
    await tester.tap(find.text('ما فهمت؟ اشرح لي'));
    await settle(tester);
    await tester.tap(find.text('لسا ما فهمت'));
    await settle(tester);
    await tester.tap(find.text('ماذا يعني هذا؟'));
    await settle(tester);
    expect(find.textContaining('ما قدرت أجاوب'), findsOneWidget);
    expect(find.text('تواصل مع المدير'), findsOneWidget);
  });
}
