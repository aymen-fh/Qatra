import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/ui/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../farms/models.dart';
import 'decision_ui.dart';

/// Zone card: crop, moisture gauge with the critical marker, temperature, humidity, AI decision badge, next irrigation (spec section 10).
class ZoneCard extends StatelessWidget {
  const ZoneCard({super.key, required this.zone, this.onTap});
  final Zone zone;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    final ar = Localizations.localeOf(context).languageCode == 'ar';
    final r = zone.readings;
    final stale = r.isStale();
    final p = zone.prediction;
    final tones = context.tones;
    return QCard(
      onTap: onTap ?? () => context.push('/zones/${zone.id}?farm=${zone.farmId}'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const ToneIcon(Icons.grass_rounded),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(zone.name, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
            Text('${zone.crop?.name(ar) ?? '—'} · ${fmtArea(zone.areaM2)}', style: TextStyle(color: tones.muted, fontSize: 13)),
          ])),
          if (zone.isIrrigating) Pill(t.irrigating, tone: Tone.blue, dot: true) else Pill(modeLabel(t, zone.mode), tone: zone.mode == 'auto' ? Tone.green : Tone.gray),
        ]),
        const SizedBox(height: 14),
        Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Text(r.soil == null ? '—' : '${fmtNum(r.soil, decimals: 0)}%', style: TextStyle(fontSize: 30, fontWeight: FontWeight.w900, color: stale ? tones.muted : null)),
          const SizedBox(width: 8),
          Expanded(child: Padding(padding: const EdgeInsets.only(bottom: 6), child: Text(t.soilMoisture, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: tones.muted, fontSize: 13)))),
          Icon(Icons.thermostat_rounded, size: 17, color: tones.amber),
          Text(r.temp == null ? ' —' : ' ${fmtNum(r.temp, decimals: 0)}°', style: const TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(width: 10),
          Icon(Icons.water_rounded, size: 17, color: tones.purple),
          Text(r.humidity == null ? ' —' : ' ${fmtNum(r.humidity, decimals: 0)}%', style: const TextStyle(fontWeight: FontWeight.w700)),
        ]),
        const SizedBox(height: 8),
        MoistureGauge(value: stale ? null : r.soil, crit: zone.thetaCrit),
        if (stale) Padding(padding: const EdgeInsets.only(top: 8), child: Row(children: [Icon(Icons.sensors_off_rounded, size: 15, color: tones.amber), const SizedBox(width: 6), Text(r.updatedAt == null ? t.noDataYet : '${t.sensorOffline} · ${ago(t, r.updatedAt)}', style: TextStyle(color: tones.amber, fontSize: 12, fontWeight: FontWeight.w700))])),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: Pill(decisionLabel(t, p), tone: decisionTone(p), icon: decisionIcon(p))),
          if (p?.recommendedStartAt != null && p!.decision != Decision.noNeed) ...[
            const SizedBox(width: 8),
            Text(fmtTime(p.recommendedStartAt!), style: TextStyle(color: tones.muted, fontWeight: FontWeight.w700, fontSize: 13)),
            if (p.recommendedVolumeL != null) Text(' · ${t.liters(fmtNum(p.recommendedVolumeL))}', style: TextStyle(color: tones.muted, fontWeight: FontWeight.w700, fontSize: 13)),
          ],
        ]),
      ]),
    );
  }
}
