import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/api_exception.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../core/ui/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../zones/decision_ui.dart';
import '../zones/irrigate_sheet.dart';
import '../zones/zone_card.dart';
import 'models.dart';
import 'providers.dart';

class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final farms = ref.watch(farmsProvider);
    final farm = ref.watch(currentFarmProvider);
    final user = ref.watch(authProvider).valueOrNull?.user;
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 16,
        title: Row(children: [
          Container(width: 38, height: 38, decoration: BoxDecoration(color: forest, borderRadius: BorderRadius.circular(12)), child: const Icon(Icons.eco_rounded, color: Colors.white, size: 22)),
          const SizedBox(width: 10),
          Text(t.appName, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 20)),
        ]),
        actions: [Padding(padding: const EdgeInsetsDirectional.only(end: 16), child: GestureDetector(onTap: () => context.go('/more'), child: CircleAvatar(backgroundColor: forest, child: Text((user?.fullName.characters.firstOrNull ?? '؟'), style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800)))))],
      ),
      body: farms.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorState(message: ApiException.from(e).message(t), onRetry: () => ref.read(farmsProvider.notifier).refresh()),
        data: (list) => farm == null
            ? EmptyState(icon: Icons.agriculture_rounded, title: t.noFarms, action: FilledButton.icon(onPressed: () => context.push('/farms/new'), icon: const Icon(Icons.add), label: Text(t.addFarm)))
            : _Body(farm: farm, farms: list, userName: user?.fullName ?? ''),
      ),
    );
  }
}

class _Body extends ConsumerWidget {
  const _Body({required this.farm, required this.farms, required this.userName});
  final Farm farm;
  final List<Farm> farms;
  final String userName;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final tones = context.tones;
    final zonesAsync = ref.watch(zonesProvider(farm.id));
    final zones = zonesAsync.valueOrNull ?? const <Zone>[];
    final sorted = [...zones]..sort((a, b) => urgency(a).compareTo(urgency(b)));
    final top = sorted.where((z) => z.prediction != null).firstOrNull;
    double? avg(Iterable<double?> v) {
      final x = v.whereType<double>().toList();
      return x.isEmpty ? null : x.reduce((a, b) => a + b) / x.length;
    }

    final fresh = zones.where((z) => !z.readings.isStale()).toList();
    final soil = avg(fresh.map((z) => z.readings.soil)), temp = avg(fresh.map((z) => z.readings.temp)), hum = avg(fresh.map((z) => z.readings.humidity));
    final updated = zones.map((z) => z.readings.updatedAt).whereType<DateTime>().fold<DateTime?>(null, (a, b) => a == null || b.isAfter(a) ? b : a);
    final anyIrrigating = zones.any((z) => z.isIrrigating);
    return RefreshIndicator(
      onRefresh: () async {
        await ref.read(zonesProvider(farm.id).notifier).refresh();
        await ref.read(farmsProvider.notifier).refresh();
      },
      child: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 28), children: [
        if (ref.watch(offlineProvider)) const OfflineBanner(),
        Text(t.greeting(userName.split(' ').first), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900)),
        Text(anyIrrigating ? t.irrigating : t.farmOk, style: TextStyle(color: tones.muted)),
        const SizedBox(height: 14),
        QCard(
          onTap: farms.length > 1 ? () => context.go('/farms') : null,
          padding: const EdgeInsets.all(12),
          child: Row(children: [
            const ToneIcon(Icons.agriculture_rounded, size: 40),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(t.currentFarm, style: TextStyle(color: tones.muted, fontSize: 12)), Text(farm.name, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))])),
            if (farms.length > 1) Text(t.change, style: const TextStyle(color: forest, fontWeight: FontWeight.w800)),
          ]),
        ),
        const SizedBox(height: 12),
        if (top != null) _Recommendation(zone: top),
        const SizedBox(height: 12),
        QCard(
          child: Column(children: [
            Row(children: [
              Expanded(child: Text(t.farmDetails, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800))),
              Consumer(builder: (_, ref, _) {
                final on = ref.watch(liveConnectedProvider).valueOrNull == true;
                return Pill(on ? t.liveOn : t.liveOff, tone: on ? Tone.green : Tone.gray, dot: true);
              }),
            ]),
            const SizedBox(height: 16),
            Row(mainAxisAlignment: MainAxisAlignment.spaceAround, children: [
              Expanded(child: StatTile(icon: Icons.water_drop_rounded, tone: Tone.blue, label: t.soilMoisture, value: soil == null ? '—' : '${fmtNum(soil)}%')),
              Expanded(child: StatTile(icon: Icons.thermostat_rounded, tone: Tone.amber, label: t.temperature, value: temp == null ? '—' : '${fmtNum(temp)}°C')),
              Expanded(child: StatTile(icon: Icons.water_rounded, tone: Tone.purple, label: t.airHumidity, value: hum == null ? '—' : '${fmtNum(hum)}%')),
            ]),
            const SizedBox(height: 12),
            Align(alignment: AlignmentDirectional.centerStart, child: Text(updated == null ? t.noDataYet : t.updatedAgo(ago(t, updated)), style: TextStyle(color: tones.muted, fontSize: 12))),
          ]),
        ),
        SectionTitle(t.zones, action: t.farmDetails, onAction: () => context.push('/farms/${farm.id}')),
        if (zonesAsync.isLoading && zones.isEmpty) const Center(child: Padding(padding: EdgeInsets.all(24), child: CircularProgressIndicator()))
        else if (zonesAsync.hasError && zones.isEmpty) ErrorState(message: ApiException.from(zonesAsync.error!).message(t), onRetry: () => ref.invalidate(zonesProvider(farm.id)))
        else if (zones.isEmpty) QCard(child: Column(children: [Text(t.noZones, textAlign: TextAlign.center), const SizedBox(height: 12), FilledButton.icon(onPressed: () => context.push('/farms/${farm.id}/zones/new'), icon: const Icon(Icons.add), label: Text(t.addZone))]))
        else for (final z in sorted) Padding(padding: const EdgeInsets.only(bottom: 12), child: ZoneCard(zone: z)),
        SectionTitle(t.waterUsage),
        Row(children: [
          Expanded(child: _Tile(icon: Icons.bar_chart_rounded, title: t.waterUsage, onTap: () => context.push('/usage?farm=${farm.id}'))),
          const SizedBox(width: 12),
          Expanded(child: _Tile(icon: Icons.notifications_none_rounded, title: t.alertCenter, onTap: () => context.go('/alerts'))),
        ]),
      ]),
    );
  }
}

class _Recommendation extends ConsumerWidget {
  const _Recommendation({required this.zone});
  final Zone zone;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final ar = Localizations.localeOf(context).languageCode == 'ar';
    final p = zone.prediction!;
    final tone = decisionTone(p);
    return QCard(
      highlight: p.decision == Decision.immediate,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          ToneIcon(decisionIcon(p), tone: tone),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${t.aiRecommendation} · ${zone.name}', style: TextStyle(color: context.tones.muted, fontSize: 12, fontWeight: FontWeight.w700)),
            Text(decisionLabel(t, p), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900)),
          ])),
        ]),
        if (p.decision != Decision.noNeed && (p.recommendedStartAt != null || p.recommendedVolumeL != null)) ...[
          const SizedBox(height: 14),
          Row(children: [
            if (p.recommendedStartAt != null) Expanded(child: _Fact(Icons.schedule_rounded, t.recommendedAt, '${fmtDay(p.recommendedStartAt!, ar)} · ${fmtTime(p.recommendedStartAt!)}')),
            if (p.recommendedVolumeL != null) Expanded(child: _Fact(Icons.water_drop_outlined, t.recommendedWater, t.liters(fmtNum(p.recommendedVolumeL)))),
          ]),
        ],
        const SizedBox(height: 14),
        Row(children: [
          Expanded(child: FilledButton.icon(onPressed: zone.isIrrigating || zone.mode == 'off' ? null : () => showIrrigateSheet(context, ref, zone), icon: const Icon(Icons.water_drop_rounded), label: Text(zone.isIrrigating ? t.irrigationInProgress : t.startIrrigation))),
          const SizedBox(width: 10),
          OutlinedButton(onPressed: () => context.push('/zones/${zone.id}?farm=${zone.farmId}'), child: Text(t.zoneDetails)),
        ]),
      ]),
    );
  }
}

class _Fact extends StatelessWidget {
  const _Fact(this.icon, this.label, this.value);
  final IconData icon;
  final String label, value;
  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(icon, size: 18, color: context.tones.green),
        const SizedBox(height: 4),
        Text(label, style: TextStyle(color: context.tones.muted, fontSize: 12)),
        Text(value, style: const TextStyle(fontWeight: FontWeight.w800)),
      ]);
}

class _Tile extends StatelessWidget {
  const _Tile({required this.icon, required this.title, required this.onTap});
  final IconData icon;
  final String title;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => QCard(onTap: onTap, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [ToneIcon(icon), const SizedBox(height: 10), Text(title, style: const TextStyle(fontWeight: FontWeight.w800))]));
}
