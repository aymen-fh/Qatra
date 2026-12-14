import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme.dart';
import '../../core/ui/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../irrigation/tank_card.dart';
import '../zones/irrigate_sheet.dart';
import 'models.dart';

/// "Flow diagram" on Home: a water drop (the tank) feeding one numbered valve per zone. Tapping a valve selects it and shows its status with the
/// start/stop control. The last button adds another irrigation path + crop (a new zone).
class FlowDiagram extends ConsumerStatefulWidget {
  const FlowDiagram({super.key, required this.farm, required this.zones});
  final Farm farm;
  final List<Zone> zones;
  @override
  ConsumerState<FlowDiagram> createState() => _FlowDiagramState();
}

class _FlowDiagramState extends ConsumerState<FlowDiagram> {
  final Set<int> selected = {0}; // several valves can be selected and opened together

  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    final ar = Localizations.localeOf(context).languageCode == 'ar';
    final tones = context.tones;
    final zones = widget.zones;
    final picked = ([for (final i in selected) if (i < zones.length) i]..sort());
    if (picked.isEmpty && zones.isNotEmpty) picked.add(0);
    return QCard(
      padding: const EdgeInsets.all(14),
      child: Column(children: [
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(color: tones.sunken, borderRadius: BorderRadius.circular(12)),
          child: Row(children: [
            Icon(Icons.water_drop_outlined, size: 16, color: tones.blue),
            const SizedBox(width: 8),
            Expanded(child: Text(t.flowHint, style: TextStyle(color: tones.muted, fontSize: 13))),
            if (zones.isNotEmpty) Pill('${picked.length} / ${zones.length}', tone: Tone.blue),
          ]),
        ),
        const SizedBox(height: 14),
        if (zones.isNotEmpty)
          LayoutBuilder(builder: (context, c) {
            final w = c.maxWidth;
            final n = zones.length;
            const nodeD = 48.0, tankD = 104.0, treeH = 62.0;
            // RTL-friendly: first valve on the right (visual order follows reading direction).
            final dir = Directionality.of(context);
            double cx(int i) {
              final f = (i + .5) / n;
              return dir == TextDirection.rtl ? w * (1 - f) : w * f;
            }
            final active = [for (final i in picked) cx(i)];
            return SizedBox(
              height: tankD + treeH + nodeD + 34,
              child: Stack(clipBehavior: Clip.none, children: [
                Positioned.fill(child: CustomPaint(painter: _PipesPainter(xs: [for (var i = 0; i < n; i++) cx(i)], active: active, w: w, top: tankD, treeH: treeH, idle: tones.line, flow: tones.blue))),
                Positioned(left: 0, right: 0, top: 0, height: tankD, child: _Tank(farmId: widget.farm.id)),
                for (var i = 0; i < n; i++)
                  Positioned(
                    left: cx(i) - 40, top: tankD + treeH - 2, width: 80,
                    child: Column(children: [
                      GestureDetector(
                        key: ValueKey('valve-${i + 1}'),
                        onTap: () => setState(() {
                          if (!selected.remove(i)) selected.add(i);
                          if (selected.isEmpty) selected.add(i); // never leave nothing selected
                        }),
                        child: AnimatedContainer(
                          duration: const Duration(milliseconds: 180), width: nodeD, height: nodeD, alignment: Alignment.center,
                          decoration: BoxDecoration(shape: BoxShape.circle, color: picked.contains(i) ? tones.blue : Colors.transparent, border: Border.all(color: picked.contains(i) ? tones.blue : tones.line, width: 2)),
                          child: Text('${i + 1}', style: TextStyle(fontSize: 19, fontWeight: FontWeight.w900, color: picked.contains(i) ? (Theme.of(context).brightness == Brightness.dark ? const Color(0xFF0D1914) : Colors.white) : tones.muted)),
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(zones[i].crop?.name(ar) ?? t.flowNoCrop, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13, color: picked.contains(i) ? null : tones.muted, fontWeight: picked.contains(i) ? FontWeight.w800 : FontWeight.w500)),
                    ]),
                  ),
              ]),
            );
          }),
        if (picked.isNotEmpty) ...[
          const SizedBox(height: 10),
          if (picked.length == 1) _SelectedPanel(zone: zones[picked.first], index: picked.first) else _MultiPanel(zones: [for (final i in picked) zones[i]], indexes: picked),
          const SizedBox(height: 12),
        ],
        OutlinedButton.icon(
          key: const Key('add-path'),
          onPressed: () => context.push('/farms/${widget.farm.id}/zones/new'),
          icon: const Icon(Icons.add_rounded), label: Text(t.addPathCrop),
          style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48)),
        ),
      ]),
    );
  }
}

/// The farm's water tank, live from the water-level sensor: a drop that fills to the reading (gentle wave + float),
/// the percentage inside it and the level status beside it. This is the only place the tank is shown.
class _Tank extends ConsumerWidget {
  const _Tank({required this.farmId});
  final String farmId;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final tones = context.tones;
    final data = ref.watch(tankProvider(farmId)).valueOrNull;
    final pct = data?.levelPct;
    final (label, tone) = tankStatus(t, data?.status);
    return Row(children: [
      const Expanded(child: SizedBox()),
      SizedBox(
        key: const Key('tank-drop'),
        width: 86, height: 104,
        child: Stack(alignment: Alignment.center, children: [
          TankDrop(levelPct: pct, size: 86),
          Positioned(bottom: 22, child: Text(pct == null ? '—' : '${pct.round()}%', key: const Key('tank-pct'),
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900, color: (pct ?? 0) >= 45 ? Colors.white : null, shadows: const [Shadow(blurRadius: 4, color: Color(0x55000000))]))),
        ]),
      ),
      Expanded(
        child: Padding(
          padding: const EdgeInsetsDirectional.only(start: 10),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Text(t.waterTank, style: TextStyle(color: tones.muted, fontSize: 12, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            FittedBox(fit: BoxFit.scaleDown, alignment: AlignmentDirectional.centerStart, child: Pill(label, tone: tone, dot: true)),
          ]),
        ),
      ),
    ]);
  }
}

class _SelectedPanel extends ConsumerWidget {
  const _SelectedPanel({required this.zone, required this.index});
  final Zone zone;
  final int index;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final tones = context.tones;
    final running = zone.isIrrigating;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: tones.sunken, borderRadius: BorderRadius.circular(12)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${t.valveNumber(index + 1)} · ${zone.name}', style: const TextStyle(fontWeight: FontWeight.w800)),
        const SizedBox(height: 2),
        Text(running ? t.flowRunning : t.flowClosed, style: TextStyle(color: running ? tones.blue : tones.muted, fontSize: 12.5)),
        const SizedBox(height: 10),
        Row(children: [
          Expanded(child: OutlinedButton(onPressed: () => context.push('/zones/${zone.id}?farm=${zone.farmId}'), child: Text(t.flowDetails))),
          const SizedBox(width: 10),
          Expanded(
            child: running
                ? FilledButton.icon(onPressed: () => stopIrrigation(context, ref, zone), icon: const Icon(Icons.stop_rounded), label: Text(t.stopIrrigation), style: FilledButton.styleFrom(backgroundColor: tones.red, foregroundColor: Colors.black))
                : FilledButton.icon(onPressed: () => showIrrigateSheet(context, ref, zone), icon: const Icon(Icons.play_arrow_rounded), label: Text(t.startIrrigation)),
          ),
        ]),
      ]),
    );
  }
}

class _MultiPanel extends ConsumerWidget {
  const _MultiPanel({required this.zones, required this.indexes});
  final List<Zone> zones;
  final List<int> indexes;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final tones = context.tones;
    final running = zones.where((z) => z.isIrrigating).toList();
    final idle = zones.where((z) => !z.isIrrigating).toList();
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: tones.sunken, borderRadius: BorderRadius.circular(12)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(t.valvesSelected(zones.length), style: const TextStyle(fontWeight: FontWeight.w800)),
        const SizedBox(height: 2),
        Text([for (var i = 0; i < zones.length; i++) '${indexes[i] + 1} · ${zones[i].name}'].join('   '), style: TextStyle(color: tones.muted, fontSize: 12.5)),
        const SizedBox(height: 10),
        Row(children: [
          if (running.isNotEmpty) ...[
            Expanded(child: FilledButton.icon(onPressed: () async { for (final z in running) { await stopIrrigation(context, ref, z); } }, icon: const Icon(Icons.stop_rounded), label: Text(t.stopRunning), style: FilledButton.styleFrom(backgroundColor: tones.red, foregroundColor: Colors.black))),
            const SizedBox(width: 10),
          ],
          if (idle.isNotEmpty) Expanded(child: FilledButton.icon(key: const Key('start-selected'), onPressed: () => showMultiIrrigateSheet(context, ref, idle), icon: const Icon(Icons.play_arrow_rounded), label: Text(t.startSelected))),
        ]),
      ]),
    );
  }
}

/// Pipes: tank -> trunk -> horizontal bus -> one drop per valve. The selected branch is drawn in the "water" colour with a dashed flow line.
class _PipesPainter extends CustomPainter {
  _PipesPainter({required this.xs, required this.active, required this.w, required this.top, required this.treeH, required this.idle, required this.flow});
  final List<double> xs;
  final List<double> active;
  final double? w, top, treeH;
  final Color idle, flow;

  @override
  void paint(Canvas canvas, Size size) {
    final mid = w! / 2, busY = top! + treeH! * .45, endY = top! + treeH!;
    Paint p(Color c, double sw) => Paint()..color = c..strokeWidth = sw..style = PaintingStyle.stroke..strokeCap = StrokeCap.round..strokeJoin = StrokeJoin.round;
    final base = p(idle, 7);
    final trunk = Path()..moveTo(mid, top! - 2)..lineTo(mid, busY);
    canvas.drawPath(trunk, base);
    if (xs.length > 1) canvas.drawLine(Offset(xs.reduce((a, b) => a < b ? a : b), busY), Offset(xs.reduce((a, b) => a > b ? a : b), busY), base);
    for (final x in xs) {
      canvas.drawLine(Offset(x, busY), Offset(x, endY), base);
    }
    for (final a in active) {
      final path = Path()..moveTo(mid, top! - 2)..lineTo(mid, busY)..lineTo(a, busY)..lineTo(a, endY);
      canvas.drawPath(path, p(flow, 7));
      final dash = p(Colors.white.withValues(alpha: .85), 1.6);
      for (final m in path.computeMetrics()) {
        for (double d = 4; d < m.length - 4; d += 9) {
          canvas.drawPath(m.extractPath(d, d + 4), dash);
        }
      }
    }
  }

  static bool _same(List<double> a, List<double> b) {
    for (var i = 0; i < a.length && i < b.length; i++) {
      if (a[i] != b[i]) return false;
    }
    return true;
  }

  @override
  bool shouldRepaint(covariant _PipesPainter o) => o.active.length != active.length || !_same(o.active, active) || o.xs.length != xs.length || o.w != w;
}
