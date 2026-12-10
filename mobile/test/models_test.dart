import 'package:flutter_test/flutter_test.dart';
import 'package:qatra/features/farms/models.dart';

Map<String, dynamic> zoneJson({Map<String, dynamic>? latest, Map<String, dynamic>? decision, Map<String, dynamic>? irrigation}) => {
      'id': 'z1', 'farm_id': 'f1', 'name': 'طماطم 1', 'mode': 'auto', 'status': 'ok', 'area_m2': 1200, 'soil_type': 'medium', 'irrigation_method': 'drip',
      'planting_date': '2026-03-01', 'moisture_target': 90, 'flow_rate_lpm': 5.0, 'emitters_count': null, 'emitter_lph': null, 'max_runtime_min': 60,
      'crop': {'id': 'c1', 'code': 'tomato', 'name_ar': 'طماطم', 'name_en': 'Tomato'}, 'theta_crit': 60.0,
      'latest': latest ?? {'soil_moisture_pct': 63.0, 'air_temp_c': 27.5, 'air_humidity_pct': 48.0, 'updated_at': DateTime.now().toUtc().toIso8601String(), 'soil_quality': 'ok'},
      'decision': decision, 'valve_state': 'closed', 'irrigation': irrigation,
    };

void main() {
  test('Zone parses the backend summary', () {
    final z = Zone.fromJson(zoneJson(decision: {'decision': 'within_hours', 'hours_to_threshold': 3.2, 'theta_now': 63, 'theta_6h': 55, 'theta_crit': 60, 'used_fallback': false, 'confidence': 0.8}));
    expect(z.crop!.name(true), 'طماطم');
    expect(z.readings.soil, 63);
    expect(z.prediction!.decision, Decision.withinHours);
    expect(z.thetaCrit, 60);
    expect(z.isIrrigating, isFalse);
    expect(z.readings.isStale(), isFalse);
  });

  test('a silent sensor is stale after 10 minutes and a missing one always is', () {
    final old = DateTime.now().toUtc().subtract(const Duration(minutes: 11)).toIso8601String();
    expect(Zone.fromJson(zoneJson(latest: {'soil_moisture_pct': 50, 'updated_at': old})).readings.isStale(), isTrue);
    expect(Zone.fromJson(zoneJson(latest: {'soil_moisture_pct': null, 'updated_at': null})).readings.isStale(), isTrue);
  });

  test('live reading patches only its own kind and refreshes the timestamp', () {
    final z = Zone.fromJson(zoneJson());
    final t = DateTime.now();
    final r = z.readings.withLive('soil_moisture', 58.2, t);
    expect((r.soil, r.temp, r.humidity), (58.2, 27.5, 48.0));
    expect(r.updatedAt, t);
  });

  test('forecast curve only contains the points that exist', () {
    final p = Prediction.fromJson({'decision': 'no_need', 'theta_now': 80, 'theta_3h': 75, 'theta_12h': 60});
    expect(p.curve, [(0.0, 80.0), (3.0, 75.0), (12.0, 60.0)]);
    expect(decisionFrom('immediate'), Decision.immediate);
    expect(decisionFrom('???'), Decision.unknown);
  });

  test('running irrigation is exposed on the zone', () {
    final z = Zone.fromJson(zoneJson(irrigation: {'event_id': 'e1', 'status': 'queued', 'planned_volume_l': 60}));
    expect(z.isIrrigating, isTrue);
    expect(z.irrigation!.plannedVolumeL, 60);
    expect(z.copyWith(irrigation: () => null).isIrrigating, isFalse);
  });

  test('water usage parses series and zones', () {
    final u = WaterUsage.fromJson({'period': 'week', 'total_l': 120.5, 'events': 2, 'saved_l': null, 'baseline_l': null,
      'series': [{'t': '2026-07-01T00:00:00+02:00', 'liters': 60}, {'t': '2026-07-02T00:00:00+02:00', 'liters': 60.5}], 'by_zone': [{'zone_id': 'z', 'name': 'بطاطا', 'liters': 120.5}]});
    expect(u.series.length, 2);
    expect(u.byZone.single, ('بطاطا', 120.5));
    expect(u.savedL, isNull);
  });

  test('notification categories drive the filter chips', () {
    NotificationItem n(String kind) => NotificationItem.fromJson({'id': 'n', 'title_ar': 'ع', 'body_ar': 'ن', 'read_at': null, 'data': {'kind': kind}});
    expect(n('security').category, 'security');
    expect(n('sensor_offline').category, 'system');
    expect(n('irrigation_soon').category, 'agri');
    expect(n('x').unread, isTrue);
    expect(n('x').asRead().unread, isFalse);
  });
}
