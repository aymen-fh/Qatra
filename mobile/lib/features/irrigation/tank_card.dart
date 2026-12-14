import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../l10n/app_localizations.dart';
import '../farms/models.dart';

/// Tank level from the water-level sensor, refreshed every 15 s (the gateway reads it every ~10 s).
final tankProvider = FutureProvider.autoDispose.family<Tank, String>((ref, farmId) async {
  final timer = Timer(const Duration(seconds: 15), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  return ref.read(apiProvider).tank(farmId);
});

/// Label + tone for a tank status from `GET /farms/{id}/tank`.
(String, Tone) tankStatus(AppLocalizations t, String? status) => switch (status) {
      'ok' => (t.tankOk, Tone.green),
      'low' => (t.tankLow, Tone.amber),
      'empty' => (t.tankEmpty, Tone.red),
      'stale' => (t.tankStale, Tone.gray),
      _ => (t.tankUnknown, Tone.gray),
    };

/// The drop itself. `levelPct == null` draws an empty outline (no reading yet).
class TankDrop extends StatefulWidget {
  const TankDrop({super.key, required this.levelPct, this.size = 110});
  final double? levelPct;
  final double size;
  @override
  State<TankDrop> createState() => _TankDropState();
}

class _TankDropState extends State<TankDrop> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(seconds: 4))..repeat();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tones = context.tones;
    final target = ((widget.levelPct ?? 0) / 100).clamp(0.0, 1.0);
    return SizedBox(
      width: widget.size, height: widget.size * 1.2,
      child: TweenAnimationBuilder<double>(
        tween: Tween(end: target), duration: const Duration(milliseconds: 900), curve: Curves.easeOutCubic,
        builder: (_, level, _) => AnimatedBuilder(
          animation: _c,
          builder: (_, _) => CustomPaint(painter: _DropPainter(level: level, phase: _c.value, water: tones.blue, outline: tones.line, back: tones.blueBg)),
        ),
      ),
    );
  }
}

class _DropPainter extends CustomPainter {
  _DropPainter({required this.level, required this.phase, required this.water, required this.outline, required this.back});
  final double level, phase;
  final Color water, outline, back;

  Path _drop(Size s) {
    final w = s.width, h = s.height;
    return Path()
      ..moveTo(w / 2, h * .02)
      ..cubicTo(w * .52, h * .22, w * .96, h * .46, w * .96, h * .68)
      ..cubicTo(w * .96, h * .88, w * .76, h * .98, w / 2, h * .98)
      ..cubicTo(w * .24, h * .98, w * .04, h * .88, w * .04, h * .68)
      ..cubicTo(w * .04, h * .46, w * .48, h * .22, w / 2, h * .02)
      ..close();
  }

  @override
  void paint(Canvas canvas, Size size) {
    final bob = math.sin(phase * 2 * math.pi) * size.height * .012; // the whole drop floats a little
    canvas.save();
    canvas.translate(0, bob);
    final drop = _drop(size);
    canvas.drawPath(drop, Paint()..color = back);
    canvas.save();
    canvas.clipPath(drop);
    final top = size.height * (.98 - level * .96); // water surface y
    final amp = level <= 0.01 ? 0.0 : size.height * .018;
    final wave = Path()..moveTo(-4, size.height + 4)..lineTo(-4, top);
    for (double x = -4; x <= size.width + 4; x += 3) {
      wave.lineTo(x, top + math.sin((x / size.width * 2 * math.pi) + phase * 2 * math.pi) * amp);
    }
    wave
      ..lineTo(size.width + 4, size.height + 4)
      ..close();
    canvas.drawPath(wave, Paint()..color = water.withValues(alpha: .85));
    final back2 = Path()..moveTo(-4, size.height + 4)..lineTo(-4, top);
    for (double x = -4; x <= size.width + 4; x += 3) {
      back2.lineTo(x, top + math.sin((x / size.width * 2 * math.pi) - phase * 2 * math.pi + 1.6) * amp * .8);
    }
    back2
      ..lineTo(size.width + 4, size.height + 4)
      ..close();
    canvas.drawPath(back2, Paint()..color = water.withValues(alpha: .35));
    canvas.restore();
    canvas.drawPath(drop, Paint()..color = water..style = PaintingStyle.stroke..strokeWidth = 2.4..strokeJoin = StrokeJoin.round);
    // small highlight
    canvas.drawPath(Path()..moveTo(size.width * .3, size.height * .62)..quadraticBezierTo(size.width * .27, size.height * .78, size.width * .36, size.height * .86),
        Paint()..color = Colors.white.withValues(alpha: .55)..style = PaintingStyle.stroke..strokeWidth = 3..strokeCap = StrokeCap.round);
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _DropPainter o) => o.level != level || o.phase != phase;
}
