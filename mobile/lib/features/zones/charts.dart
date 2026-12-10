import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../farms/models.dart';

/// Moisture history line with the critical level as a dashed red line. Live points are appended by the caller.
class MoistureChart extends StatelessWidget {
  const MoistureChart({super.key, required this.points, this.crit, this.range = const Duration(hours: 24)});
  final List<ReadingPoint> points;
  final double? crit;
  final Duration range;

  @override
  Widget build(BuildContext context) {
    final tones = context.tones;
    if (points.length < 2) return SizedBox(height: 180, child: Center(child: Icon(Icons.show_chart_rounded, size: 40, color: tones.muted)));
    final end = DateTime.now();
    final start = end.subtract(range);
    final spots = [for (final p in points) FlSpot(p.t.difference(start).inMinutes.toDouble(), p.v.clamp(0, 100))];
    final total = range.inMinutes.toDouble();
    return SizedBox(
      height: 190,
      child: Directionality(
        textDirection: TextDirection.ltr, // time runs left->right on charts even in Arabic
        child: LineChart(LineChartData(
          minX: 0, maxX: total, minY: 0, maxY: 100,
          gridData: FlGridData(drawVerticalLine: false, horizontalInterval: 25, getDrawingHorizontalLine: (_) => FlLine(color: tones.line, strokeWidth: 1)),
          borderData: FlBorderData(show: false),
          titlesData: FlTitlesData(
            topTitles: const AxisTitles(), rightTitles: const AxisTitles(),
            leftTitles: AxisTitles(sideTitles: SideTitles(showTitles: true, reservedSize: 34, interval: 25, getTitlesWidget: (v, _) => Text('${v.toInt()}', style: TextStyle(fontSize: 11, color: tones.muted)))),
            bottomTitles: AxisTitles(sideTitles: SideTitles(showTitles: true, reservedSize: 24, interval: total / 4, getTitlesWidget: (v, _) {
              final t = start.add(Duration(minutes: v.toInt()));
              return Padding(padding: const EdgeInsets.only(top: 6), child: Text(range.inHours <= 24 ? fmtTime(t) : '${tripoli(t).day}/${tripoli(t).month}', style: TextStyle(fontSize: 11, color: tones.muted)));
            })),
          ),
          extraLinesData: ExtraLinesData(horizontalLines: [if (crit != null) HorizontalLine(y: crit!, color: tones.red, strokeWidth: 1.5, dashArray: [6, 4])]),
          lineTouchData: LineTouchData(touchTooltipData: LineTouchTooltipData(getTooltipItems: (spots) => [for (final s in spots) LineTooltipItem('${s.y.toStringAsFixed(0)}%', const TextStyle(color: Colors.white, fontWeight: FontWeight.w800))])),
          lineBarsData: [LineChartBarData(spots: spots, isCurved: true, curveSmoothness: .2, color: forest, barWidth: 2.6, dotData: const FlDotData(show: false), belowBarData: BarAreaData(show: true, color: forest.withValues(alpha: .12)))],
        )),
      ),
    );
  }
}

/// Forecast curve: moisture now -> +1/3/6/12 h with the critical level.
class ForecastChart extends StatelessWidget {
  const ForecastChart({super.key, required this.prediction, required this.nowLabel, required this.hoursLabel});
  final Prediction prediction;
  final String nowLabel;
  final String Function(int) hoursLabel;

  @override
  Widget build(BuildContext context) {
    final tones = context.tones;
    final pts = prediction.curve;
    if (pts.length < 2) return const SizedBox.shrink();
    final crit = prediction.thetaCrit;
    return SizedBox(
      height: 170,
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: LineChart(LineChartData(
          minX: 0, maxX: 12, minY: 0, maxY: 100,
          gridData: FlGridData(drawVerticalLine: false, horizontalInterval: 25, getDrawingHorizontalLine: (_) => FlLine(color: tones.line, strokeWidth: 1)),
          borderData: FlBorderData(show: false),
          titlesData: FlTitlesData(
            topTitles: const AxisTitles(), rightTitles: const AxisTitles(),
            leftTitles: AxisTitles(sideTitles: SideTitles(showTitles: true, reservedSize: 34, interval: 25, getTitlesWidget: (v, _) => Text('${v.toInt()}', style: TextStyle(fontSize: 11, color: tones.muted)))),
            bottomTitles: AxisTitles(sideTitles: SideTitles(showTitles: true, reservedSize: 24, getTitlesWidget: (v, _) {
              if (![0, 1, 3, 6, 12].contains(v.toInt()) || v != v.toInt()) return const SizedBox.shrink();
              return Padding(padding: const EdgeInsets.only(top: 6), child: Text(v == 0 ? nowLabel : '+${v.toInt()}h', style: TextStyle(fontSize: 11, color: tones.muted)));
            })),
          ),
          extraLinesData: ExtraLinesData(horizontalLines: [if (crit != null) HorizontalLine(y: crit, color: tones.red, strokeWidth: 1.5, dashArray: [6, 4])]),
          lineBarsData: [LineChartBarData(spots: [for (final p in pts) FlSpot(p.$1, p.$2.clamp(0, 100))], isCurved: true, curveSmoothness: .25, color: tones.blue, barWidth: 2.6, dashArray: [2, 0], dotData: const FlDotData(show: true), belowBarData: BarAreaData(show: true, color: tones.blue.withValues(alpha: .1)))],
        )),
      ),
    );
  }
}
