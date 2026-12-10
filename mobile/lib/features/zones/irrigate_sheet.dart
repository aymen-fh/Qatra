import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_exception.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../core/ui/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../farms/models.dart';
import '../farms/providers.dart';

/// Manual irrigation: pick duration or volume, review, confirm. The command is queued in the cloud and executed by the farm gateway through
/// its normal interlocks, so success here means "accepted", not "water is flowing" (the zone card shows queued -> running -> done live).
Future<void> showIrrigateSheet(BuildContext context, WidgetRef ref, Zone zone) async {
  await showModalBottomSheet<void>(context: context, isScrollControlled: true, showDragHandle: true, builder: (_) => _IrrigateSheet(zone: zone, ref: ref));
}

Future<void> stopIrrigation(BuildContext context, WidgetRef ref, Zone zone) async {
  final t = AppLocalizations.of(context);
  try {
    await ref.read(apiProvider).stop(zone.id);
    if (context.mounted) showSnack(context, t.stopSent);
    ref.read(zonesProvider(zone.farmId).notifier).refresh();
  } catch (e) {
    if (context.mounted) showSnack(context, ApiException.from(e).message(t), error: true);
  }
}

class _IrrigateSheet extends StatefulWidget {
  const _IrrigateSheet({required this.zone, required this.ref});
  final Zone zone;
  final WidgetRef ref;
  @override
  State<_IrrigateSheet> createState() => _IrrigateSheetState();
}

class _IrrigateSheetState extends State<_IrrigateSheet> {
  bool byVolume = false;
  late double minutes;
  late double liters;
  bool sending = false;
  String? error;

  Zone get z => widget.zone;
  double get flow => z.flowRateLpm ?? 0;

  @override
  void initState() {
    super.initState();
    final rec = z.prediction?.recommendedDurationMin;
    minutes = ((rec != null && rec >= 1 ? rec : 15).clamp(1, z.maxRuntimeMin)).roundToDouble();
    liters = (flow > 0 ? minutes * flow : 50).roundToDouble();
  }

  double get effectiveMinutes => byVolume && flow > 0 ? liters / flow : minutes;
  double get effectiveLiters => flow > 0 ? effectiveMinutes * flow : liters;
  bool get tooLong => effectiveMinutes > z.maxRuntimeMin;

  Future<void> send() async {
    final t = AppLocalizations.of(context);
    setState(() {
      sending = true;
      error = null;
    });
    try {
      await widget.ref.read(apiProvider).irrigate(z.id, minutes: byVolume ? null : minutes, liters: byVolume ? liters : null);
      widget.ref.read(zonesProvider(z.farmId).notifier).refresh();
      if (mounted) {
        Navigator.pop(context);
        showSnack(context, t.commandSent);
      }
    } catch (e) {
      setState(() {
        sending = false;
        error = ApiException.from(e).message(t);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    final ar = Localizations.localeOf(context).languageCode == 'ar';
    final tones = context.tones;
    final maxMin = z.maxRuntimeMin.toDouble();
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 0, 20, 20 + MediaQuery.of(context).viewInsets.bottom),
      child: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Center(child: ToneIcon(Icons.water_drop_rounded, size: 56, tone: Tone.blue)),
          const SizedBox(height: 12),
          Text(t.confirmIrrigationTitle, textAlign: TextAlign.center, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
          const SizedBox(height: 6),
          Text(t.confirmIrrigationText, textAlign: TextAlign.center, style: TextStyle(color: tones.muted)),
          const SizedBox(height: 16),
          if (flow > 0)
            SegmentedButton<bool>(
              segments: [ButtonSegment(value: false, label: Text(t.byDuration), icon: const Icon(Icons.timer_outlined)), ButtonSegment(value: true, label: Text(t.byVolume), icon: const Icon(Icons.opacity_rounded))],
              selected: {byVolume},
              onSelectionChanged: (s) => setState(() => byVolume = s.first),
            ),
          const SizedBox(height: 12),
          if (!byVolume) ...[
            Row(children: [Text(t.duration, style: const TextStyle(fontWeight: FontWeight.w800)), const Spacer(), Text('${fmtNum(minutes)} ${t.minutesUnit}', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18))]),
            Slider(value: minutes.clamp(1, maxMin), min: 1, max: maxMin, divisions: (maxMin - 1).round().clamp(1, 200), onChanged: (v) => setState(() => minutes = v.roundToDouble())),
            Wrap(spacing: 8, children: [for (final m in [5, 10, 15, 30, 45].where((m) => m <= maxMin)) ChoiceChip(label: Text('$m ${t.minutesUnit}'), selected: minutes == m, onSelected: (_) => setState(() => minutes = m.toDouble()))]),
          ] else ...[
            Row(children: [Text(t.volume, style: const TextStyle(fontWeight: FontWeight.w800)), const Spacer(), Text('${fmtNum(liters)} ${t.litersUnit}', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18))]),
            Slider(value: liters.clamp(5, flow * maxMin), min: 5, max: flow * maxMin, onChanged: (v) => setState(() => liters = v.roundToDouble())),
          ],
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(color: tones.sunken, borderRadius: BorderRadius.circular(12), border: Border.all(color: tones.line)),
            child: Column(children: [
              _row(t.zone, z.name),
              _row(t.crop, z.crop?.name(ar) ?? '—'),
              _row(t.duration, '${fmtNum(effectiveMinutes, decimals: 1)} ${t.minutesUnit}'),
              if (flow > 0) _row(t.volume, '${fmtNum(effectiveLiters)} ${t.litersUnit}'),
            ]),
          ),
          if (tooLong || error != null)
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Text(error ?? t.errMaxRuntime, style: TextStyle(color: tones.red, fontWeight: FontWeight.w700)),
            ),
          const SizedBox(height: 16),
          Row(children: [
            Expanded(child: OutlinedButton(onPressed: sending ? null : () => Navigator.pop(context), child: Text(t.cancel))),
            const SizedBox(width: 12),
            Expanded(flex: 2, child: FilledButton.icon(onPressed: sending || tooLong ? null : send, icon: sending ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)) : const Icon(Icons.water_drop_rounded), label: Text(t.confirm))),
          ]),
        ]),
      ),
    );
  }

  Widget _row(String k, String v) => Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Row(children: [Text(k, style: TextStyle(color: context.tones.muted)), const Spacer(), Flexible(child: Text(v, style: const TextStyle(fontWeight: FontWeight.w800)))]));
}
