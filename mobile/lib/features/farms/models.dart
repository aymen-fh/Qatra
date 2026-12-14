import '../../core/json.dart';

class Farm {
  Farm({required this.id, required this.name, this.locationText, this.lat, this.lng, this.areaM2, this.defaultSoilType});
  final String id;
  final String name;
  final String? locationText;
  final double? lat, lng, areaM2;
  final String? defaultSoilType;

  factory Farm.fromJson(Map<String, dynamic> j) => Farm(
      id: j['id'] as String, name: j['name'] as String, locationText: j['location_text'] as String?, lat: asDouble(j['lat']), lng: asDouble(j['lng']),
      areaM2: asDouble(j['area_m2']), defaultSoilType: j['default_soil_type'] as String?);
}

class Crop {
  Crop({required this.id, required this.code, required this.nameAr, required this.nameEn, this.category, this.isPerennial = false, this.isActive = true});
  final String id, code, nameAr, nameEn;
  final bool isActive; // false = in the FAO catalogue but not enabled by the admin yet (shown, not selectable)
  final String? category;
  final bool isPerennial;
  String name(bool ar) => ar ? nameAr : nameEn;

  factory Crop.fromJson(Map<String, dynamic> j) => Crop(
      id: j['id'] as String, code: j['code'] as String, nameAr: j['name_ar'] as String, nameEn: j['name_en'] as String,
      category: j['category'] as String?, isPerennial: j['is_perennial'] == true, isActive: j['is_active'] != false);
}

class Tank {
  Tank({this.levelPct, required this.status, this.updatedAt});
  final double? levelPct;
  final String status; // ok | low | empty | stale | unknown
  final DateTime? updatedAt;
  factory Tank.fromJson(Map<String, dynamic> j) => Tank(levelPct: asDouble(j['level_pct']), status: j['status'] as String? ?? 'unknown', updatedAt: asDate(j['updated_at']));
}

class SoilType {
  SoilType({required this.code, required this.nameAr, required this.nameEn});
  final String code, nameAr, nameEn;
  factory SoilType.fromJson(Map<String, dynamic> j) => SoilType(code: j['code'] as String, nameAr: j['name_ar'] as String, nameEn: j['name_en'] as String);
}

class Readings {
  Readings({this.soil, this.temp, this.humidity, this.updatedAt, this.soilQuality});
  final double? soil, temp, humidity;
  final DateTime? updatedAt;
  final String? soilQuality;

  factory Readings.fromJson(Map<String, dynamic> j) => Readings(
      soil: asDouble(j['soil_moisture_pct']), temp: asDouble(j['air_temp_c']), humidity: asDouble(j['air_humidity_pct']),
      updatedAt: asDate(j['updated_at']), soilQuality: j['soil_quality'] as String?);

  Readings withLive(String kind, double v, DateTime t) => Readings(
      soil: kind == 'soil_moisture' ? v : soil, temp: kind == 'air_temperature' ? v : temp, humidity: kind == 'air_humidity' ? v : humidity,
      updatedAt: t, soilQuality: soilQuality);

  /// The zone card treats data older than 10 minutes as a silent sensor (same rule as the gateway).
  bool isStale([DateTime? now]) => updatedAt == null || (now ?? DateTime.now()).difference(updatedAt!).inMinutes >= 10;
}

enum Decision { noNeed, withinHours, immediate, unknown }

Decision decisionFrom(String? s) => switch (s) {
      'no_need' => Decision.noNeed,
      'within_hours' => Decision.withinHours,
      'immediate' => Decision.immediate,
      _ => Decision.unknown,
    };

class Prediction {
  Prediction({required this.decision, this.createdAt, this.thetaNow, this.theta1h, this.theta3h, this.theta6h, this.theta12h, this.thetaCrit,
    this.hoursToThreshold, this.recommendedStartAt, this.recommendedVolumeL, this.recommendedDurationMin, this.confidence, this.usedFallback = false,
    this.explanationAr, this.explanationEn, this.source});
  final Decision decision;
  final DateTime? createdAt, recommendedStartAt;
  final double? thetaNow, theta1h, theta3h, theta6h, theta12h, thetaCrit, hoursToThreshold, recommendedVolumeL, recommendedDurationMin, confidence;
  final bool usedFallback;
  final String? explanationAr, explanationEn, source;

  factory Prediction.fromJson(Map<String, dynamic> j) => Prediction(
      decision: decisionFrom(j['decision'] as String?), createdAt: asDate(j['created_at']), thetaNow: asDouble(j['theta_now']), theta1h: asDouble(j['theta_1h']),
      theta3h: asDouble(j['theta_3h']), theta6h: asDouble(j['theta_6h']), theta12h: asDouble(j['theta_12h']), thetaCrit: asDouble(j['theta_crit']),
      hoursToThreshold: asDouble(j['hours_to_threshold']), recommendedStartAt: asDate(j['recommended_start_at']), recommendedVolumeL: asDouble(j['recommended_volume_l']),
      recommendedDurationMin: asDouble(j['recommended_duration_min']), confidence: asDouble(j['confidence']), usedFallback: j['used_fallback'] == true,
      explanationAr: j['explanation_ar'] as String?, explanationEn: j['explanation_en'] as String?, source: j['source'] as String?);

  String? explanation(bool ar) => ar ? explanationAr : explanationEn;

  /// (hours ahead, moisture %) pairs that exist, for the forecast curve.
  List<(double, double)> get curve => [
        if (thetaNow != null) (0.0, thetaNow!),
        if (theta1h != null) (1.0, theta1h!),
        if (theta3h != null) (3.0, theta3h!),
        if (theta6h != null) (6.0, theta6h!),
        if (theta12h != null) (12.0, theta12h!),
      ];
}

class RunningIrrigation {
  RunningIrrigation({required this.eventId, required this.status, this.startedAt, this.plannedVolumeL, this.trigger});
  final String eventId, status;
  final DateTime? startedAt;
  final double? plannedVolumeL;
  final String? trigger;
  factory RunningIrrigation.fromJson(Map<String, dynamic> j) => RunningIrrigation(
      eventId: j['event_id'] as String, status: j['status'] as String, startedAt: asDate(j['started_at']), plannedVolumeL: asDouble(j['planned_volume_l']), trigger: j['trigger'] as String?);
}

class Zone {
  Zone({required this.id, required this.farmId, required this.name, required this.mode, required this.areaM2, required this.soilType, required this.irrigationMethod,
    required this.readings, this.crop, this.thetaCrit, this.prediction, this.valveState, this.irrigation, this.plantingDate, this.moistureTarget = 90,
    this.flowRateLpm, this.emittersCount, this.emitterLph, this.maxRuntimeMin = 60});
  final String id, farmId, name, mode, soilType, irrigationMethod;
  final double areaM2, moistureTarget;
  final double? thetaCrit, flowRateLpm, emitterLph;
  final int? emittersCount;
  final int maxRuntimeMin;
  final Crop? crop;
  final Readings readings;
  final Prediction? prediction;
  final String? valveState;
  final RunningIrrigation? irrigation;
  final DateTime? plantingDate;

  bool get isIrrigating => irrigation != null;

  factory Zone.fromJson(Map<String, dynamic> j) {
    final c = j['crop'];
    final d = j['decision'];
    final run = j['irrigation'];
    return Zone(
      id: j['id'] as String, farmId: j['farm_id'] as String, name: j['name'] as String, mode: j['mode'] as String, areaM2: asDouble(j['area_m2']) ?? 0,
      soilType: j['soil_type'] as String, irrigationMethod: j['irrigation_method'] as String, readings: Readings.fromJson(asMap(j['latest'])),
      crop: c is Map ? Crop.fromJson(Map<String, dynamic>.from(c)) : null,
      thetaCrit: asDouble(j['theta_crit']), prediction: d is Map ? Prediction.fromJson(Map<String, dynamic>.from(d)) : null,
      valveState: j['valve_state'] as String?, irrigation: run is Map ? RunningIrrigation.fromJson(Map<String, dynamic>.from(run)) : null,
      plantingDate: asDate(j['planting_date']), moistureTarget: asDouble(j['moisture_target']) ?? 90, flowRateLpm: asDouble(j['flow_rate_lpm']),
      emittersCount: asInt(j['emitters_count']), emitterLph: asDouble(j['emitter_lph']), maxRuntimeMin: asInt(j['max_runtime_min']) ?? 60);
  }

  Zone copyWith({Readings? readings, Prediction? prediction, RunningIrrigation? Function()? irrigation, String? mode}) => Zone(
      id: id, farmId: farmId, name: name, mode: mode ?? this.mode, areaM2: areaM2, soilType: soilType, irrigationMethod: irrigationMethod,
      readings: readings ?? this.readings, crop: crop, thetaCrit: thetaCrit, prediction: prediction ?? this.prediction, valveState: valveState,
      irrigation: irrigation != null ? irrigation() : this.irrigation, plantingDate: plantingDate, moistureTarget: moistureTarget, flowRateLpm: flowRateLpm,
      emittersCount: emittersCount, emitterLph: emitterLph, maxRuntimeMin: maxRuntimeMin);
}

class IrrigationEvent {
  IrrigationEvent({required this.id, required this.trigger, required this.status, this.startedAt, this.plannedStart, this.durationS, this.plannedVolumeL,
    this.actualVolumeL, this.moistureBefore, this.moistureAfter, this.abortReason});
  final String id, trigger, status;
  final DateTime? startedAt, plannedStart;
  final int? durationS;
  final double? plannedVolumeL, actualVolumeL, moistureBefore, moistureAfter;
  final String? abortReason;
  DateTime? get when => startedAt ?? plannedStart;
  double? get liters => actualVolumeL ?? (status == 'completed' ? plannedVolumeL : null);

  factory IrrigationEvent.fromJson(Map<String, dynamic> j) => IrrigationEvent(
      id: j['id'] as String, trigger: j['trigger'] as String, status: j['status'] as String, startedAt: asDate(j['started_at']), plannedStart: asDate(j['planned_start']),
      durationS: asInt(j['duration_s']), plannedVolumeL: asDouble(j['planned_volume_l']), actualVolumeL: asDouble(j['actual_volume_l']),
      moistureBefore: asDouble(j['moisture_before']), moistureAfter: asDouble(j['moisture_after']), abortReason: j['abort_reason'] as String?);
}

class ReadingPoint {
  ReadingPoint(this.t, this.v);
  final DateTime t;
  final double v;
}

class WaterUsage {
  WaterUsage({required this.period, required this.totalL, required this.events, required this.series, required this.byZone, this.savedL, this.baselineL});
  final String period;
  final double totalL;
  final int events;
  final double? savedL, baselineL;
  final List<(DateTime, double)> series;
  final List<(String, double)> byZone;

  factory WaterUsage.fromJson(Map<String, dynamic> j) => WaterUsage(
      period: j['period'] as String, totalL: asDouble(j['total_l']) ?? 0, events: asInt(j['events']) ?? 0, savedL: asDouble(j['saved_l']), baselineL: asDouble(j['baseline_l']),
      series: [for (final p in asList(j['series'])) (DateTime.parse((p as Map)['t'] as String), asDouble(p['liters']) ?? 0)],
      byZone: [for (final z in asList(j['by_zone'])) ((z as Map)['name'] as String, asDouble(z['liters']) ?? 0)]);
}

class NotificationItem {
  NotificationItem({required this.id, required this.titleAr, required this.bodyAr, this.titleEn, this.bodyEn, this.createdAt, this.readAt, this.data, this.alertId});
  final String id, titleAr, bodyAr;
  final String? titleEn, bodyEn;
  final String? alertId; // the alert this notification tells about (so the same alert is not listed twice)
  final DateTime? createdAt, readAt;
  final Map<String, dynamic>? data;
  bool get unread => readAt == null;
  String title(bool ar) => ar ? titleAr : (titleEn ?? titleAr);
  String body(bool ar) => ar ? bodyAr : (bodyEn ?? bodyAr);
  /// Category for the filter chips: security / system / agriculture.
  String get category {
    final k = data?['kind'] as String?;
    if (k == 'security') return 'security';
    if (k != null && (k.contains('sensor') || k.contains('pump') || k.contains('valve') || k.contains('device') || k.contains('offline'))) return 'system';
    return 'agri';
  }

  NotificationItem asRead() => NotificationItem(id: id, titleAr: titleAr, bodyAr: bodyAr, titleEn: titleEn, bodyEn: bodyEn, createdAt: createdAt, readAt: DateTime.now(), data: data, alertId: alertId);

  factory NotificationItem.fromJson(Map<String, dynamic> j) => NotificationItem(
      id: j['id'] as String, titleAr: j['title_ar'] as String, bodyAr: j['body_ar'] as String, titleEn: j['title_en'] as String?, bodyEn: j['body_en'] as String?,
      createdAt: asDate(j['created_at']), readAt: asDate(j['read_at']), data: j['data'] is Map ? Map<String, dynamic>.from(j['data'] as Map) : null, alertId: j['alert_id'] as String?);
}

class SessionInfo {
  SessionInfo({required this.id, required this.userAgent, required this.ip, required this.createdAt, required this.current});
  final String id;
  final String? userAgent, ip;
  final DateTime? createdAt;
  final bool current;
  factory SessionInfo.fromJson(Map<String, dynamic> j) => SessionInfo(
      id: j['id'] as String, userAgent: j['user_agent'] as String?, ip: j['ip'] as String?, createdAt: asDate(j['created_at']), current: j['current'] == true);
}

class UserProfile {
  UserProfile({required this.id, required this.fullName, this.email, this.phone, required this.role, required this.mfaEnabled, this.preferredLang});
  final String id, fullName, role;
  final String? email, phone; // farmers who signed up themselves have a phone and no email
  final bool mfaEnabled;
  final String? preferredLang;
  factory UserProfile.fromJson(Map<String, dynamic> j) => UserProfile(
      id: j['id'] as String, fullName: j['full_name'] as String, email: j['email'] as String?, phone: j['phone'] as String?, role: j['role'] as String, mfaEnabled: j['mfa_enabled'] == true, preferredLang: j['preferred_lang'] as String?);
}
