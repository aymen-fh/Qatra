import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/api_exception.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../core/ui/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../farms/models.dart';
import '../farms/providers.dart';
import 'charts.dart';
import 'decision_ui.dart';
import 'irrigate_sheet.dart';

class ZoneDetailScreen extends ConsumerStatefulWidget {
  const ZoneDetailScreen({super.key, required this.zoneId, required this.farmId});
  final String zoneId, farmId;
  @override
  ConsumerState<ZoneDetailScreen> createState() => _ZoneDetailScreenState();
}

class _ZoneDetailScreenState extends ConsumerState<ZoneDetailScreen> {
  HistoryRange range = HistoryRange.h24;

  Future<void> _setMode(Zone z, String mode) async {
    final t = AppLocalizations.of(context);
    try {
      await ref.read(apiProvider).setMode(z.id, mode);
      await ref.read(zonesProvider(z.farmId).notifier).refresh();
    } catch (e) {
      if (mounted) showSnack(context, ApiException.from(e).message(t), error: true);
    }
  }

  Future<void> _delete(Zone z) async {
    final t = AppLocalizations.of(context);
    final ok = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(title: Text(t.deleteZoneTitle), content: Text(t.deleteZoneText), actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: Text(t.cancel)), TextButton(onPressed: () => Navigator.pop(c, true), child: Text(t.delete, style: TextStyle(color: c.tones.red)))]));
    if (ok != true) return;
    try {
      await ref.read(apiProvider).deleteZone(z.id);
      await ref.read(zonesProvider(z.farmId).notifier).refresh();
      if (mounted) context.pop();
    } catch (e) {
      if (mounted) showSnack(context, ApiException.from(e).message(t), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    final ar = Localizations.localeOf(context).languageCode == 'ar';
    final tones = context.tones;
    final zones = ref.watch(zonesProvider(widget.farmId));
    final z = zones.valueOrNull?.where((x) => x.id == widget.zoneId).firstOrNull;
    if (z == null) {
      return Scaffold(appBar: AppBar(), body: zones.isLoading ? const Center(child: CircularProgressIndicator()) : ErrorState(message: t.errNotFound, onRetry: () => ref.invalidate(zonesProvider(widget.farmId))));
    }
    final rec = ref.watch(recommendationProvider(z.id));
    final p = rec.valueOrNull ?? z.prediction;
    final readings = ref.watch(readingsProvider((z.id, range)));
    final events = ref.watch(irrigationEventsProvider(z.id));
    final r = z.readings;
    return Scaffold(
      appBar: AppBar(title: Text(z.name), actions: [
        PopupMenuButton<String>(onSelected: (v) => v == 'edit' ? context.push('/zones/${z.id}/edit?farm=${z.farmId}') : _delete(z), itemBuilder: (_) => [PopupMenuItem(value: 'edit', child: Text(t.edit)), PopupMenuItem(value: 'delete', child: Text(t.delete))]),
      ]),
      body: RefreshIndicator(
        onRefresh: () async {
          await ref.read(zonesProvider(z.farmId).notifier).refresh();
          ref.invalidate(recommendationProvider(z.id));
          ref.invalidate(readingsProvider);
          ref.invalidate(irrigationEventsProvider(z.id));
        },
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 32), children: [
          if (ref.watch(offlineProvider)) const OfflineBanner(),
          QCard(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              ToneIcon(Icons.grass_rounded, size: 48),
              const SizedBox(width: 12),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(z.crop?.name(ar) ?? '—', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                Text('${fmtArea(z.areaM2)} · ${methodLabel(t, z.irrigationMethod)}', style: TextStyle(color: tones.muted, fontSize: 13)),
              ])),
              Consumer(builder: (_, ref, _) => Pill(ref.watch(liveConnectedProvider).valueOrNull == true ? t.liveOn : t.liveOff, tone: ref.watch(liveConnectedProvider).valueOrNull == true ? Tone.green : Tone.gray, dot: true)),
            ]),
            const SizedBox(height: 18),
            Row(mainAxisAlignment: MainAxisAlignment.spaceAround, children: [
              Expanded(child: StatTile(icon: Icons.water_drop_rounded, tone: Tone.blue, label: t.soilMoisture, value: r.soil == null ? '—' : '${fmtNum(r.soil)}%', dim: r.isStale())),
              Expanded(child: StatTile(icon: Icons.thermostat_rounded, tone: Tone.amber, label: t.temperature, value: r.temp == null ? '—' : '${fmtNum(r.temp)}°C', dim: r.isStale())),
              Expanded(child: StatTile(icon: Icons.water_rounded, tone: Tone.purple, label: t.airHumidity, value: r.humidity == null ? '—' : '${fmtNum(r.humidity)}%', dim: r.isStale())),
            ]),
            const SizedBox(height: 14),
            MoistureGauge(value: r.isStale() ? null : r.soil, crit: z.thetaCrit),
            const SizedBox(height: 6),
            Row(children: [
              if (z.thetaCrit != null) Text(t.criticalLevel(ltr('${fmtNum(z.thetaCrit)}%')), style: TextStyle(color: tones.red, fontSize: 12, fontWeight: FontWeight.w700)),
              const Spacer(),
              Text(r.updatedAt == null ? t.noDataYet : t.updatedAgo(ago(t, r.updatedAt)), style: TextStyle(color: tones.muted, fontSize: 12)),
            ]),
          ])),
          const SizedBox(height: 12),
          _decisionCard(context, z, p, rec.valueOrNull?.explanation(ar)),
          const SizedBox(height: 12),
          _controlCard(context, z),
          SectionTitle(t.liveReadings),
          QCard(child: Column(children: [
            SegmentedButton<HistoryRange>(
              showSelectedIcon: false,
              segments: [ButtonSegment(value: HistoryRange.h24, label: Text(t.range24h)), ButtonSegment(value: HistoryRange.d7, label: Text(t.range7d)), ButtonSegment(value: HistoryRange.d30, label: Text(t.range30d))],
              selected: {range},
              onSelectionChanged: (s) => setState(() => range = s.first),
            ),
            const SizedBox(height: 14),
            readings.when(
              data: (pts) => MoistureChart(points: pts, crit: z.thetaCrit, range: switch (range) { HistoryRange.h24 => const Duration(hours: 24), HistoryRange.d7 => const Duration(days: 7), HistoryRange.d30 => const Duration(days: 30) }),
              loading: () => const SizedBox(height: 190, child: Center(child: CircularProgressIndicator())),
              error: (e, _) => SizedBox(height: 190, child: ErrorState(message: ApiException.from(e).message(t), onRetry: () => ref.invalidate(readingsProvider))),
            ),
          ])),
          if (p != null && p.curve.length >= 2) ...[
            SectionTitle(t.forecast),
            QCard(child: ForecastChart(prediction: p, nowLabel: t.now, hoursLabel: (n) => t.inHours(n))),
          ],
          SectionTitle(t.irrigationHistory),
          events.when(
            data: (list) => list.isEmpty
                ? QCard(child: Text(t.noHistory, style: TextStyle(color: tones.muted)))
                : QCard(padding: EdgeInsets.zero, child: Column(children: [for (var i = 0; i < list.length; i++) ...[if (i > 0) const Divider(), EventRow(event: list[i])]])),
            loading: () => const Center(child: Padding(padding: EdgeInsets.all(24), child: CircularProgressIndicator())),
            error: (e, _) => ErrorState(message: ApiException.from(e).message(t), onRetry: () => ref.invalidate(irrigationEventsProvider(z.id))),
          ),
        ]),
      ),
    );
  }

  Widget _decisionCard(BuildContext context, Zone z, Prediction? p, String? why) {
    final t = AppLocalizations.of(context);
    final tones = context.tones;
    return QCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [ToneIcon(Icons.auto_awesome_rounded, tone: decisionTone(p)), const SizedBox(width: 12), Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(t.aiRecommendation, style: TextStyle(color: tones.muted, fontSize: 12, fontWeight: FontWeight.w700)),
          Text(decisionLabel(t, p), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900)),
        ]))]),
        if (p != null && p.decision != Decision.noNeed) ...[
          const SizedBox(height: 14),
          Row(children: [
            if (p.recommendedStartAt != null) Expanded(child: _fact(Icons.schedule_rounded, t.recommendedAt, '${fmtDay(p.recommendedStartAt!, Localizations.localeOf(context).languageCode == 'ar')} · ${fmtTime(p.recommendedStartAt!)}')),
            if (p.recommendedVolumeL != null) Expanded(child: _fact(Icons.water_drop_outlined, t.recommendedWater, t.liters(fmtNum(p.recommendedVolumeL)))),
            if (p.recommendedDurationMin != null) Expanded(child: _fact(Icons.timer_outlined, t.recommendedDuration, t.minutesShort(fmtNum(p.recommendedDurationMin)))),
          ]),
        ],
        if (why != null) ...[
          const SizedBox(height: 12),
          Container(padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: tones.sunken, borderRadius: BorderRadius.circular(12)), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(t.whyThis, style: const TextStyle(fontWeight: FontWeight.w800)),
            const SizedBox(height: 4),
            Text(why, style: TextStyle(color: tones.muted, height: 1.5)),
          ])),
        ],
        if (p != null) ...[
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 6, children: [
            Pill(p.usedFallback ? t.sourceRules : t.sourceModel, tone: p.usedFallback ? Tone.gray : Tone.purple, icon: p.usedFallback ? Icons.rule_rounded : Icons.psychology_rounded),
            if (p.confidence != null && !p.usedFallback) Pill('${t.confidence} ${ltr('${fmtNum(p.confidence! * 100)}%')}', tone: Tone.blue),
          ]),
        ],
      ]),
    );
  }

  Widget _fact(IconData icon, String label, String value) => Builder(builder: (context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(icon, size: 18, color: context.tones.green),
        const SizedBox(height: 4),
        Text(label, style: TextStyle(color: context.tones.muted, fontSize: 11)),
        Text(value, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13)),
      ]));

  Widget _controlCard(BuildContext context, Zone z) {
    final t = AppLocalizations.of(context);
    final tones = context.tones;
    final run = z.irrigation;
    return QCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Container(width: 52, height: 52, decoration: BoxDecoration(color: run != null ? forest : tones.blueBg, shape: BoxShape.circle), child: Icon(Icons.water_drop_rounded, color: run != null ? Colors.white : tones.blue)),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(run == null ? t.notIrrigating : t.irrigating, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900)),
            Text(run == null ? t.manualControl : (run.status == 'queued' ? t.irrigationQueued : (run.plannedVolumeL != null ? t.liters(fmtNum(run.plannedVolumeL)) : t.irrigationInProgress)), style: TextStyle(color: tones.muted, fontSize: 13)),
          ])),
          if (z.valveState != null) Pill(switch (z.valveState) { 'open' => t.valveOpen, 'fault' => t.valveFault, _ => t.valveClosed }, tone: z.valveState == 'open' ? Tone.blue : (z.valveState == 'fault' ? Tone.red : Tone.gray)),
        ]),
        const SizedBox(height: 14),
        if (run == null) FilledButton.icon(onPressed: z.mode == 'off' ? null : () => showIrrigateSheet(context, ref, z), icon: const Icon(Icons.water_drop_rounded), label: Text(t.startIrrigation))
        else FilledButton.icon(style: FilledButton.styleFrom(backgroundColor: const Color(0xFFD74747), foregroundColor: Colors.white), onPressed: () => stopIrrigation(context, ref, z), icon: const Icon(Icons.stop_rounded), label: Text(t.stopIrrigation)),
        const SizedBox(height: 16),
        Text(t.irrigationMode, style: const TextStyle(fontWeight: FontWeight.w800)),
        const SizedBox(height: 8),
        SegmentedButton<String>(
          showSelectedIcon: false,
          segments: [ButtonSegment(value: 'auto', label: Text(t.modeAuto)), ButtonSegment(value: 'manual', label: Text(t.modeManual)), ButtonSegment(value: 'off', label: Text(t.modeOff))],
          selected: {z.mode},
          onSelectionChanged: (s) => _setMode(z, s.first),
        ),
        const SizedBox(height: 6),
        Text(switch (z.mode) { 'auto' => t.modeAutoHelp, 'manual' => t.modeManualHelp, _ => t.modeOffHelp }, style: TextStyle(color: tones.muted, fontSize: 12)),
      ]),
    );
  }
}

class EventRow extends StatelessWidget {
  const EventRow({super.key, required this.event, this.zoneName});
  final IrrigationEvent event;
  final String? zoneName;

  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    final ar = Localizations.localeOf(context).languageCode == 'ar';
    final tones = context.tones;
    final when = event.when;
    final sub = [
      triggerLabel(t, event.trigger),
      if (event.durationS != null && event.durationS! > 0) t.minutesShort(fmtNum(event.durationS! / 60)),
      if (event.moistureBefore != null && event.moistureAfter != null) t.moistureBeforeAfter(ltr('${fmtNum(event.moistureBefore)}%'), ltr('${fmtNum(event.moistureAfter)}%')),
    ].join(' · ');
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      child: Row(children: [
        ToneIcon(event.trigger == 'manual' ? Icons.touch_app_rounded : Icons.auto_awesome_rounded, tone: event.trigger == 'manual' ? Tone.blue : Tone.green, size: 40),
        const SizedBox(width: 12),
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('${zoneName != null ? '$zoneName · ' : ''}${when == null ? '—' : '${fmtDay(when, ar)} · ${fmtTime(when)}'}', style: const TextStyle(fontWeight: FontWeight.w800)),
          Text(sub, style: TextStyle(color: tones.muted, fontSize: 12)),
        ])),
        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          if (event.liters != null) Text(t.liters(fmtNum(event.liters)), style: const TextStyle(fontWeight: FontWeight.w900)),
          const SizedBox(height: 4),
          Pill(statusLabel(t, event.status), tone: statusTone(event.status)),
        ]),
      ]),
    );
  }
}
