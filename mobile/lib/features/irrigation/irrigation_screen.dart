import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/top_bar.dart';
import '../../core/api/api_exception.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../core/ui/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../farms/models.dart';
import '../farms/providers.dart';
import '../zones/decision_ui.dart';
import '../zones/irrigate_sheet.dart';
import '../zones/zone_detail_screen.dart';

/// Tab "الري": every zone with its status and a start/stop button, then the recent irrigation history of the farm.
class IrrigationScreen extends ConsumerWidget {
  const IrrigationScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final farm = ref.watch(currentFarmProvider);
    if (farm == null) return Scaffold(appBar: qAppBar(context, title: t.irrigation), body: EmptyState(icon: Icons.agriculture_rounded, title: t.noFarms));
    final zones = ref.watch(zonesProvider(farm.id));
    return Scaffold(
      appBar: qAppBar(context, title: t.irrigation, actions: [TextButton.icon(onPressed: () => context.push('/usage?farm=${farm.id}'), icon: const Icon(Icons.bar_chart_rounded), label: Text(t.waterUsage))]),
      body: zones.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorState(message: ApiException.from(e).message(t), onRetry: () => ref.invalidate(zonesProvider(farm.id))),
        data: (list) => RefreshIndicator(
          onRefresh: () => ref.read(zonesProvider(farm.id).notifier).refresh(),
          child: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 28), children: [
            if (ref.watch(offlineProvider)) const OfflineBanner(),
            if (list.isEmpty) EmptyState(icon: Icons.grass_rounded, title: t.noZones)
            else ...[
              for (final z in list) Padding(padding: const EdgeInsets.only(bottom: 12), child: _ZoneControl(zone: z)),
              SectionTitle(t.irrigationHistory),
              _History(zones: list),
            ],
            const SizedBox(height: 8),
            Row(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(Icons.shield_outlined, size: 14, color: context.tones.muted), const SizedBox(width: 6), Text(t.secureNote, style: TextStyle(color: context.tones.muted, fontSize: 12))]),
          ]),
        ),
      ),
    );
  }
}

class _ZoneControl extends ConsumerWidget {
  const _ZoneControl({required this.zone});
  final Zone zone;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final tones = context.tones;
    final run = zone.irrigation;
    return QCard(
      onTap: () => context.push('/zones/${zone.id}?farm=${zone.farmId}'),
      child: Column(children: [
        Row(children: [
          Container(width: 48, height: 48, decoration: BoxDecoration(color: run != null ? forest : tones.blueBg, shape: BoxShape.circle), child: Icon(Icons.water_drop_rounded, color: run != null ? Colors.white : tones.blue)),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(zone.name, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
            Text(run == null ? '${t.notIrrigating} · ${modeLabel(t, zone.mode)}' : (run.status == 'queued' ? t.irrigationQueued : t.irrigationInProgress), style: TextStyle(color: tones.muted, fontSize: 13)),
          ])),
          Text(zone.readings.soil == null ? '—' : '${fmtNum(zone.readings.soil)}%', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
        ]),
        const SizedBox(height: 12),
        SizedBox(
          width: double.infinity,
          child: run == null
              ? FilledButton.icon(onPressed: zone.mode == 'off' ? null : () => showIrrigateSheet(context, ref, zone), icon: const Icon(Icons.water_drop_rounded), label: Text(t.startIrrigation))
              : FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: const Color(0xFFD74747), foregroundColor: Colors.white), onPressed: () => stopIrrigation(context, ref, zone), icon: const Icon(Icons.stop_rounded), label: Text(t.stopIrrigation)),
        ),
        const SizedBox(height: 14),
        Align(alignment: AlignmentDirectional.centerStart, child: Text(t.irrigationMode, style: const TextStyle(fontWeight: FontWeight.w800))),
        const SizedBox(height: 8),
        SegmentedButton<String>(
          showSelectedIcon: false,
          segments: [ButtonSegment(value: 'auto', label: Text(t.modeAuto)), ButtonSegment(value: 'manual', label: Text(t.modeManual)), ButtonSegment(value: 'off', label: Text(t.modeOff))],
          selected: {zone.mode},
          onSelectionChanged: (s) async {
            try {
              await ref.read(apiProvider).setMode(zone.id, s.first);
              await ref.read(zonesProvider(zone.farmId).notifier).refresh();
            } catch (e) {
              if (context.mounted) showSnack(context, ApiException.from(e).message(t), error: true);
            }
          },
        ),
        const SizedBox(height: 6),
        Align(alignment: AlignmentDirectional.centerStart, child: Text(switch (zone.mode) { 'auto' => t.modeAutoHelp, 'manual' => t.modeManualHelp, _ => t.modeOffHelp }, style: TextStyle(color: tones.muted, fontSize: 12))),
      ]),
    );
  }
}

class _History extends ConsumerWidget {
  const _History({required this.zones});
  final List<Zone> zones;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final all = <(Zone, IrrigationEvent)>[];
    var loading = false;
    for (final z in zones) {
      final e = ref.watch(irrigationEventsProvider(z.id));
      loading |= e.isLoading;
      for (final ev in e.valueOrNull ?? const <IrrigationEvent>[]) {
        all.add((z, ev));
      }
    }
    all.sort((a, b) => (b.$2.when ?? DateTime(2000)).compareTo(a.$2.when ?? DateTime(2000)));
    if (all.isEmpty) return loading ? const Center(child: Padding(padding: EdgeInsets.all(24), child: CircularProgressIndicator())) : QCard(child: Text(t.noHistory, style: TextStyle(color: context.tones.muted)));
    final shown = all.take(15).toList();
    return QCard(padding: EdgeInsets.zero, child: Column(children: [for (var i = 0; i < shown.length; i++) ...[if (i > 0) const Divider(), EventRow(event: shown[i].$2, zoneName: shown[i].$1.name)]]));
  }
}

/// Water usage: day (hourly), week/month (daily) bars, total, litres saved against a fixed schedule, and a per-zone breakdown.
class UsageScreen extends ConsumerStatefulWidget {
  const UsageScreen({super.key, required this.farmId});
  final String farmId;
  @override
  ConsumerState<UsageScreen> createState() => _UsageScreenState();
}

class _UsageScreenState extends ConsumerState<UsageScreen> {
  String period = 'week';

  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    final tones = context.tones;
    final usage = ref.watch(waterUsageProvider((widget.farmId, period)));
    return Scaffold(
      appBar: qAppBar(context, title: t.waterUsage),
      body: RefreshIndicator(
        onRefresh: () async => ref.invalidate(waterUsageProvider),
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 28), children: [
          SegmentedButton<String>(
            showSelectedIcon: false,
            segments: [ButtonSegment(value: 'day', label: Text(t.periodDay)), ButtonSegment(value: 'week', label: Text(t.periodWeek)), ButtonSegment(value: 'month', label: Text(t.periodMonth))],
            selected: {period},
            onSelectionChanged: (s) => setState(() => period = s.first),
          ),
          const SizedBox(height: 16),
          usage.when(
            loading: () => const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator())),
            error: (e, _) => ErrorState(message: ApiException.from(e).message(t), onRetry: () => ref.invalidate(waterUsageProvider)),
            data: (u) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Expanded(child: QCard(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(t.totalWater, style: TextStyle(color: tones.muted, fontSize: 12)), const SizedBox(height: 4), Text(t.liters(fmtNum(u.totalL)), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900)), Text('${t.irrigationEvents}: ${u.events}', style: TextStyle(color: tones.muted, fontSize: 12))]))),
                const SizedBox(width: 12),
                Expanded(child: QCard(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(t.savedWater, style: TextStyle(color: tones.muted, fontSize: 12)), const SizedBox(height: 4), Text(u.savedL == null ? '—' : t.liters(fmtNum(u.savedL)), style: TextStyle(fontSize: 22, fontWeight: FontWeight.w900, color: tones.green)), Text(t.savedHint, style: TextStyle(color: tones.muted, fontSize: 10), maxLines: 2, overflow: TextOverflow.ellipsis)]))),
              ]),
              const SizedBox(height: 12),
              QCard(child: u.totalL == 0 ? SizedBox(height: 160, child: Center(child: Text(t.noUsage, style: TextStyle(color: tones.muted)))) : _bars(context, u)),
              if (u.byZone.isNotEmpty) ...[
                SectionTitle(t.byZone),
                QCard(child: Column(children: [for (final z in u.byZone) _zoneBar(context, z.$1, z.$2, u.byZone.first.$2)])),
              ],
            ]),
          ),
        ]),
      ),
    );
  }

  Widget _bars(BuildContext context, WaterUsage u) {
    final tones = context.tones;
    final maxY = u.series.map((e) => e.$2).fold<double>(0, (a, b) => b > a ? b : a);
    final hourly = u.period == 'day';
    return SizedBox(
      height: 190,
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: BarChart(BarChartData(
          maxY: maxY * 1.2 == 0 ? 1 : maxY * 1.2,
          gridData: FlGridData(drawVerticalLine: false, getDrawingHorizontalLine: (_) => FlLine(color: tones.line, strokeWidth: 1)),
          borderData: FlBorderData(show: false),
          titlesData: FlTitlesData(
            topTitles: const AxisTitles(), rightTitles: const AxisTitles(),
            leftTitles: AxisTitles(sideTitles: SideTitles(showTitles: true, reservedSize: 40, getTitlesWidget: (v, m) => v == m.max ? const SizedBox.shrink() : Text(fmtNum(v), style: TextStyle(fontSize: 10, color: tones.muted)))),
            bottomTitles: AxisTitles(sideTitles: SideTitles(showTitles: true, reservedSize: 22, getTitlesWidget: (v, _) {
              final i = v.toInt();
              final step = hourly ? 4 : (u.series.length > 10 ? 5 : 1);
              if (i < 0 || i >= u.series.length || i % step != 0) return const SizedBox.shrink();
              final d = u.series[i].$1;
              return Padding(padding: const EdgeInsets.only(top: 4), child: Text(hourly ? '${two(d.hour)}h' : '${d.day}/${d.month}', style: TextStyle(fontSize: 10, color: tones.muted)));
            })),
          ),
          barGroups: [for (var i = 0; i < u.series.length; i++) BarChartGroupData(x: i, barRods: [BarChartRodData(toY: u.series[i].$2, color: tones.blue, width: hourly ? 6 : (u.series.length > 10 ? 6 : 14), borderRadius: BorderRadius.circular(4))])],
        )),
      ),
    );
  }

  Widget _zoneBar(BuildContext context, String name, double v, double max) {
    final tones = context.tones;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Column(children: [
        Row(children: [Expanded(child: Text(name, style: const TextStyle(fontWeight: FontWeight.w700))), Text(AppLocalizations.of(context).liters(fmtNum(v)), style: const TextStyle(fontWeight: FontWeight.w800))]),
        const SizedBox(height: 6),
        ClipRRect(borderRadius: BorderRadius.circular(99), child: LinearProgressIndicator(value: max == 0 ? 0 : v / max, minHeight: 8, backgroundColor: tones.grayBg, color: tones.blue)),
      ]),
    );
  }
}
