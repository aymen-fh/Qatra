import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_exception.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../auth/auth_controller.dart';
import 'models.dart';

/// True while the screen data comes from the local cache because the server cannot be reached.
final offlineProvider = StateProvider<bool>((_) => false);

class SelectedFarm extends Notifier<String?> {
  @override
  String? build() => ref.read(sharedPrefsProvider).getString('farm_id');
  void select(String id) {
    state = id;
    ref.read(sharedPrefsProvider).setString('farm_id', id);
  }
}

final selectedFarmIdProvider = NotifierProvider<SelectedFarm, String?>(SelectedFarm.new);

class FarmsNotifier extends AsyncNotifier<List<Farm>> {
  @override
  Future<List<Farm>> build() async {
    ref.watch(authProvider.select((a) => a.valueOrNull?.user?.id));
    return _load();
  }

  Future<List<Farm>> _load() async {
    final cache = ref.read(cacheProvider);
    try {
      final farms = await ref.read(apiProvider).farms();
      await cache.write('farms', [for (final f in farms) {'id': f.id, 'name': f.name, 'location_text': f.locationText, 'lat': f.lat, 'lng': f.lng, 'area_m2': f.areaM2, 'default_soil_type': f.defaultSoilType}]);
      ref.read(offlineProvider.notifier).state = false;
      return farms;
    } catch (e) {
      final c = cache.read('farms');
      if (ApiException.from(e).network && c is List) {
        ref.read(offlineProvider.notifier).state = true;
        return [for (final f in c) Farm.fromJson(asMap(f))];
      }
      rethrow;
    }
  }

  Future<void> refresh() async => state = await AsyncValue.guard(_load);
}

final farmsProvider = AsyncNotifierProvider<FarmsNotifier, List<Farm>>(FarmsNotifier.new);

/// The farm the home screen shows: the remembered one if it still exists, otherwise the first.
final currentFarmProvider = Provider<Farm?>((ref) {
  final farms = ref.watch(farmsProvider).valueOrNull;
  if (farms == null || farms.isEmpty) return null;
  final id = ref.watch(selectedFarmIdProvider);
  return farms.firstWhere((f) => f.id == id, orElse: () => farms.first);
});

final cropsProvider = FutureProvider<List<Crop>>((ref) async {
  final cache = ref.read(cacheProvider);
  try {
    final r = await ref.read(dioProvider).get('/crops', queryParameters: {'all': true});
    await cache.write('crops', r.data);
    return [for (final c in asList(r.data)) Crop.fromJson(asMap(c))];
  } catch (e) {
    final c = cache.read('crops');
    if (c is List) return [for (final x in c) Crop.fromJson(asMap(x))];
    rethrow;
  }
});

final soilTypesProvider = FutureProvider<List<SoilType>>((ref) async {
  final cache = ref.read(cacheProvider);
  try {
    final r = await ref.read(dioProvider).get('/soil-types');
    await cache.write('soil', r.data);
    return [for (final c in asList(r.data)) SoilType.fromJson(asMap(c))];
  } catch (e) {
    final c = cache.read('soil');
    if (c is List) return [for (final x in c) SoilType.fromJson(asMap(x))];
    rethrow;
  }
});

/// Zones of one farm with their latest readings/decision. Patched in place by WebSocket events and re-fetched every minute as a safety net.
class ZonesNotifier extends FamilyAsyncNotifier<List<Zone>, String> {
  Timer? _poll;

  @override
  Future<List<Zone>> build(String farmId) async {
    ref.listen(liveEventsProvider, (_, next) => next.whenData(_onEvent));
    _poll = Timer.periodic(const Duration(seconds: 60), (_) => refresh());
    ref.onDispose(() => _poll?.cancel());
    return _load();
  }

  Future<List<Zone>> _load() async {
    final cache = ref.read(cacheProvider);
    final key = 'zones.$arg';
    try {
      final raw = await ref.read(apiProvider).zonesRaw(arg);
      await cache.write(key, raw);
      ref.read(offlineProvider.notifier).state = false;
      return [for (final z in raw) Zone.fromJson(asMap(z))];
    } catch (e) {
      final c = cache.read(key);
      if (ApiException.from(e).network && c is List) {
        ref.read(offlineProvider.notifier).state = true;
        return [for (final z in c) Zone.fromJson(asMap(z))];
      }
      rethrow;
    }
  }

  Future<void> refresh() async {
    final next = await AsyncValue.guard(_load);
    if (next.hasValue || !state.hasValue) state = next; // a failed background refresh must not wipe good data
  }

  void _onEvent(Map<String, dynamic> m) {
    final zones = state.valueOrNull;
    if (zones == null) return;
    final id = m['line_id'] as String?;
    final idx = id == null ? -1 : zones.indexWhere((z) => z.id == id);
    if (idx < 0) return;
    final z = zones[idx];
    Zone? patched;
    switch (m['type']) {
      case 'reading':
        final t = asDate(m['t']) ?? DateTime.now();
        patched = z.copyWith(readings: z.readings.withLive(m['kind'] as String, asDouble(m['value']) ?? 0, t));
      case 'irrigation':
        final status = m['status'] as String?;
        if (status == 'queued' || status == 'running' || status == 'stopping') {
          patched = z.copyWith(irrigation: () => RunningIrrigation(eventId: m['event_id'] as String, status: status == 'stopping' ? 'running' : status!, startedAt: z.irrigation?.startedAt, plannedVolumeL: z.irrigation?.plannedVolumeL));
          if (status == 'stopping') {
            refresh();
            return;
          }
        } else {
          patched = z.copyWith(irrigation: () => null);
          refresh(); // finished: pull the final numbers
        }
      case 'prediction':
        refresh();
        return;
      default:
        return;
    }
    state = AsyncData([...zones]..[idx] = patched);
  }
}

final zonesProvider = AsyncNotifierProvider.family<ZonesNotifier, List<Zone>, String>(ZonesNotifier.new);

/// Keeps the WebSocket subscribed to the current farm and its zones.
final liveBinderProvider = Provider<void>((ref) {
  final farm = ref.watch(currentFarmProvider);
  final zones = farm == null ? null : ref.watch(zonesProvider(farm.id)).valueOrNull;
  ref.read(liveProvider).setChannels({if (farm != null) 'farm:${farm.id}', for (final z in zones ?? const <Zone>[]) 'line:${z.id}'});
});

final recommendationProvider = FutureProvider.autoDispose.family<Prediction?, String>((ref, zoneId) {
  ref.listen(liveEventsProvider, (_, n) => n.whenData((m) {
        if (m['type'] == 'prediction' && m['line_id'] == zoneId) ref.invalidateSelf();
      }));
  return ref.read(apiProvider).recommendation(zoneId);
});

enum HistoryRange { h24, d7, d30 }

final readingsProvider = FutureProvider.autoDispose.family<List<ReadingPoint>, (String, HistoryRange)>((ref, key) {
  final (zoneId, range) = key;
  final from = DateTime.now().subtract(switch (range) { HistoryRange.h24 => const Duration(hours: 24), HistoryRange.d7 => const Duration(days: 7), HistoryRange.d30 => const Duration(days: 30) });
  return ref.read(apiProvider).readings(zoneId, from: from, interval: range == HistoryRange.h24 ? '5m' : (range == HistoryRange.d7 ? '1h' : '1d'));
});

final irrigationEventsProvider = FutureProvider.autoDispose.family<List<IrrigationEvent>, String>((ref, zoneId) {
  ref.listen(liveEventsProvider, (_, n) => n.whenData((m) {
        if (m['type'] == 'irrigation' && m['line_id'] == zoneId) ref.invalidateSelf();
      }));
  return ref.read(apiProvider).events(zoneId);
});

final waterUsageProvider = FutureProvider.autoDispose.family<WaterUsage, (String, String)>((ref, key) => ref.read(apiProvider).waterUsage(key.$1, key.$2));

class NotificationsNotifier extends AsyncNotifier<({List<NotificationItem> items, int unread})> {
  @override
  Future<({List<NotificationItem> items, int unread})> build() async {
    ref.watch(authProvider.select((a) => a.valueOrNull?.user?.id));
    ref.listen(liveEventsProvider, (_, n) => n.whenData((m) {
          if (m['type'] == 'notification' || m['type'] == 'alert') refresh();
        }));
    return _load();
  }

  Future<({List<NotificationItem> items, int unread})> _load() async {
    final cache = ref.read(cacheProvider);
    try {
      final r0 = await ref.read(apiProvider).notifications();
      final farm = ref.read(currentFarmProvider);
      List<NotificationItem> alerts = const [];
      if (farm != null) {
        try {
          alerts = await ref.read(apiProvider).alerts(farm.id);
        } catch (_) {/* alerts are additive; notifications alone are fine */}
      }
      final told = {for (final n in r0.items) if (n.alertId != null) 'alert:${n.alertId}'}; // already shown through its notification
      final merged = [...r0.items, ...alerts.where((a) => !told.contains(a.id))]..sort((a, b) => (b.createdAt ?? DateTime(2000)).compareTo(a.createdAt ?? DateTime(2000)));
      final r = (items: merged, unread: r0.unread);
      await cache.write('notifications', [for (final n in r.items) {'id': n.id, 'title_ar': n.titleAr, 'body_ar': n.bodyAr, 'title_en': n.titleEn, 'body_en': n.bodyEn, 'created_at': n.createdAt?.toUtc().toIso8601String(), 'read_at': n.readAt?.toUtc().toIso8601String(), 'data': n.data}]);
      return r;
    } catch (e) {
      final c = cache.read('notifications');
      if (ApiException.from(e).network && c is List) {
        final items = [for (final n in c) NotificationItem.fromJson(asMap(n))];
        return (items: items, unread: items.where((n) => n.unread).length);
      }
      rethrow;
    }
  }

  Future<void> refresh() async => state = await AsyncValue.guard(_load);

  Future<void> markRead(NotificationItem n) async {
    if (!n.unread) return;
    final cur = state.valueOrNull;
    if (cur != null) state = AsyncData((items: [for (final x in cur.items) x.id == n.id ? x.asRead() : x], unread: cur.unread - 1));
    try {
      await ref.read(apiProvider).markRead(n.id);
    } catch (_) {
      refresh();
    }
  }

  Future<void> markAllRead() async {
    final cur = state.valueOrNull;
    if (cur != null) state = AsyncData((items: [for (final x in cur.items) x.asRead()], unread: 0));
    try {
      await ref.read(apiProvider).markAllRead();
    } catch (_) {
      refresh();
    }
  }
}

final notificationsProvider = AsyncNotifierProvider<NotificationsNotifier, ({List<NotificationItem> items, int unread})>(NotificationsNotifier.new);
