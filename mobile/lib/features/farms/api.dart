import 'package:dio/dio.dart';

import '../../core/json.dart';
import 'models.dart';

/// Thin typed wrapper over the farmer endpoints of the backend (`/api/v1`). Errors propagate as [DioException]; callers map them with ApiException.from.
class QatraApi {
  QatraApi(this._d);
  final Dio _d;

  Future<List<Farm>> farms() async => [for (final f in asList((await _d.get('/farms')).data)) Farm.fromJson(asMap(f))];
  Future<Farm> createFarm(Map<String, dynamic> body) async => Farm.fromJson(asMap((await _d.post('/farms', data: body)).data));
  Future<Farm> updateFarm(String id, Map<String, dynamic> body) async => Farm.fromJson(asMap((await _d.patch('/farms/$id', data: body)).data));
  Future<void> deleteFarm(String id) => _d.delete('/farms/$id');

  Future<List<Object?>> zonesRaw(String farmId) async => asList((await _d.get('/farms/$farmId/lines')).data);
  Future<Zone> zone(String id) async => Zone.fromJson(asMap((await _d.get('/lines/$id')).data));
  Future<Zone> createZone(String farmId, Map<String, dynamic> body) async => Zone.fromJson(asMap((await _d.post('/farms/$farmId/lines', data: body)).data));
  Future<Zone> updateZone(String id, Map<String, dynamic> body) async => Zone.fromJson(asMap((await _d.patch('/lines/$id', data: body)).data));
  Future<void> deleteZone(String id) => _d.delete('/lines/$id');
  Future<void> setMode(String zoneId, String mode) => _d.patch('/lines/$zoneId/mode', data: {'mode': mode});

  Future<List<Crop>> crops() async => [for (final c in asList((await _d.get('/crops')).data)) Crop.fromJson(asMap(c))];
  /// Is [on] (default today) a good time to plant this crop? -> {status: good|near|bad|unknown, suitable, message_ar, ...}
  Future<Map<String, dynamic>> plantingCheck(String cropId, {DateTime? on}) async => asMap((await _d.get('/crops/$cropId/planting-check', queryParameters: {if (on != null) 'on': '${on.year}-${on.month.toString().padLeft(2, '0')}-${on.day.toString().padLeft(2, '0')}'})).data);
  /// v3 hardware has no water-tank sensor: always "unknown" (the home diagram hides the level).
  Future<Tank> tank(String farmId) async => Tank(status: 'unknown');
  Future<List<SoilType>> soilTypes() async => [for (final c in asList((await _d.get('/soil-types')).data)) SoilType.fromJson(asMap(c))];

  Future<Prediction?> recommendation(String zoneId) async {
    try {
      return Prediction.fromJson(asMap((await _d.get('/lines/$zoneId/recommendation')).data));
    } on DioException catch (e) {
      if (e.response?.statusCode == 404) return null; // "no prediction yet" is a normal state, not an error
      rethrow;
    }
  }

  Future<List<ReadingPoint>> readings(String zoneId, {required DateTime from, required String interval, String kind = 'soil_moisture'}) async {
    final r = await _d.get('/lines/$zoneId/readings', queryParameters: {'from': from.toUtc().toIso8601String(), 'interval': interval, 'kind': kind});
    return [for (final p in asList(asMap(r.data)['points'])) ReadingPoint(DateTime.parse((p as Map)['t'] as String).toLocal(), asDouble(p['v']) ?? 0)];
  }

  Future<List<IrrigationEvent>> events(String zoneId, {int limit = 30}) async =>
      [for (final e in asList((await _d.get('/lines/$zoneId/irrigation-events', queryParameters: {'limit': limit})).data)) IrrigationEvent.fromJson(asMap(e))];

  Future<void> irrigate(String zoneId, {double? minutes, double? liters}) =>
      _d.post('/lines/$zoneId/irrigate', data: {'duration_min': ?minutes, 'volume_l': ?liters, 'confirm': true});
  Future<void> stop(String zoneId) => _d.post('/lines/$zoneId/stop');

  Future<WaterUsage> waterUsage(String farmId, String period) async => WaterUsage.fromJson(asMap((await _d.get('/farms/$farmId/water-usage', queryParameters: {'period': period})).data));

  Future<({List<NotificationItem> items, int unread})> notifications() async {
    final m = asMap((await _d.get('/notifications', queryParameters: {'limit': 100})).data);
    return (items: [for (final n in asList(m['items'])) NotificationItem.fromJson(asMap(n))], unread: asInt(m['unread']) ?? 0);
  }

  Future<List<NotificationItem>> alerts(String farmId) async => [
        for (final a in asList((await _d.get('/farms/$farmId/alerts', queryParameters: {'limit': 50})).data).map(asMap))
          if (a['kind'] != 'low_moisture') // the irrigation notification already covers low moisture
            NotificationItem(id: 'alert:${a['id']}', titleAr: _alertTitleAr(a['kind'] as String), titleEn: _alertTitleEn(a['kind'] as String), bodyAr: a['message_ar'] as String, bodyEn: a['message_en'] as String?,
                createdAt: asDate(a['created_at']), readAt: asDate(a['acknowledged_at']) ?? asDate(a['created_at']), data: {'line_id': a['line_id'], 'kind': a['kind']})
      ];

  /// Plain-language help for one notification (built-in guide), then a question to the helper, then a request to the admin.
  Future<({String what, List<String> steps})> explain(String id) async {
    final m = asMap((await _d.get('/notifications/$id/explain')).data);
    return (what: m['what'] as String, steps: [for (final s in asList(m['do'])) s as String]);
  }

  Future<({String? answer, bool ai})> ask(String id, String question) async {
    final m = asMap((await _d.post('/notifications/$id/ask', data: {'question': question})).data);
    return (answer: m['answer'] as String?, ai: m['source'] == 'ai');
  }

  Future<void> contactAdmin(String id) => _d.post('/notifications/$id/contact-admin');

  Future<void> markRead(String id) => _d.patch('/notifications/$id', data: {'read': true});
  Future<void> markAllRead() => _d.post('/notifications/read-all');
  Future<void> registerPushToken(String token, String platform) => _d.post('/push-tokens', data: {'fcm_token': token, 'platform': platform});
  Future<void> removePushToken(String token, String platform) => _d.delete('/push-tokens', data: {'fcm_token': token, 'platform': platform});

  Future<UserProfile> me() async => UserProfile.fromJson(asMap((await _d.get('/auth/me')).data));
  Future<List<SessionInfo>> sessions() async => [for (final s in asList((await _d.get('/auth/sessions')).data)) SessionInfo.fromJson(asMap(s))];
  Future<void> revokeSession(String id) => _d.delete('/auth/sessions/$id');
  Future<void> changePassword(String current, String next) => _d.post('/auth/password/change', data: {'current_password': current, 'new_password': next});
  Future<void> logout({bool all = false}) => _d.post('/auth/logout', data: {'all_devices': all});
}

String _alertTitleAr(String k) => switch (k) {
      'sensor_offline' => 'المستشعر لا يرسل بيانات',
      'pump_fault' => 'عطل في المضخة',
      'valve_fault' => 'عطل في الصمام',
      'irrigation_failed' => 'فشل الري',
      'security' => 'تنبيه أمني',
      _ => 'قراءة غير طبيعية',
    };

String _alertTitleEn(String k) => switch (k) {
      'sensor_offline' => 'Sensor not reporting',
      'pump_fault' => 'Pump fault',
      'valve_fault' => 'Valve fault',
      'irrigation_failed' => 'Irrigation failed',
      'security' => 'Security alert',
      _ => 'Abnormal reading',
    };
