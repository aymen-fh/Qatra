import 'package:flutter/material.dart';

import '../../l10n/app_localizations.dart';
import '../theme.dart';

class QCard extends StatelessWidget {
  const QCard({super.key, required this.child, this.padding = const EdgeInsets.all(16), this.onTap, this.highlight = false});
  final Widget child;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;
  final bool highlight;

  @override
  Widget build(BuildContext context) {
    final radius = BorderRadius.circular(16);
    return Card(
      shape: RoundedRectangleBorder(borderRadius: radius, side: BorderSide(color: highlight ? forest : context.tones.line, width: highlight ? 1.6 : 1)),
      child: InkWell(borderRadius: radius, onTap: onTap, child: Padding(padding: padding, child: child)),
    );
  }
}

class ToneIcon extends StatelessWidget {
  const ToneIcon(this.icon, {super.key, this.tone = Tone.green, this.size = 44});
  final IconData icon;
  final Tone tone;
  final double size;

  @override
  Widget build(BuildContext context) {
    final (fg, bg) = context.tones.of(tone);
    return Container(width: size, height: size, decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(size * .3)), child: Icon(icon, color: fg, size: size * .5));
  }
}

class Pill extends StatelessWidget {
  const Pill(this.text, {super.key, this.tone = Tone.green, this.dot = false, this.icon});
  final String text;
  final Tone tone;
  final bool dot;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final (fg, bg) = context.tones.of(tone);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(99)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        if (dot) Container(width: 7, height: 7, margin: const EdgeInsetsDirectional.only(end: 6), decoration: BoxDecoration(color: fg, shape: BoxShape.circle)),
        if (icon != null) Padding(padding: const EdgeInsetsDirectional.only(end: 5), child: Icon(icon, size: 14, color: fg)),
        Flexible(child: Text(text, style: TextStyle(color: fg, fontSize: 12, fontWeight: FontWeight.w800), overflow: TextOverflow.ellipsis)),
      ]),
    );
  }
}

class SectionTitle extends StatelessWidget {
  const SectionTitle(this.text, {super.key, this.action, this.onAction});
  final String text;
  final String? action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(2, 22, 2, 10),
        child: Row(children: [
          Expanded(child: Text(text, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800))),
          if (action != null) TextButton(onPressed: onAction, child: Text(action!, style: const TextStyle(color: forest, fontWeight: FontWeight.w800))),
        ]),
      );
}

class StatTile extends StatelessWidget {
  const StatTile({super.key, required this.icon, required this.tone, required this.label, required this.value, this.dim = false});
  final IconData icon;
  final Tone tone;
  final String label, value;
  final bool dim;

  @override
  Widget build(BuildContext context) => Opacity(
        opacity: dim ? .55 : 1,
        child: Column(children: [
          ToneIcon(icon, tone: tone, size: 40),
          const SizedBox(height: 8),
          Text(value, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)),
          const SizedBox(height: 2),
          Text(label, textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: context.tones.muted)),
        ]),
      );
}

class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.icon, required this.title, this.text, this.action});
  final IconData icon;
  final String title;
  final String? text;
  final Widget? action;

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            ToneIcon(icon, tone: Tone.gray, size: 64),
            const SizedBox(height: 16),
            Text(title, textAlign: TextAlign.center, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
            if (text != null) ...[const SizedBox(height: 6), Text(text!, textAlign: TextAlign.center, style: TextStyle(color: context.tones.muted))],
            if (action != null) ...[const SizedBox(height: 16), action!],
          ]),
        ),
      );
}

class ErrorState extends StatelessWidget {
  const ErrorState({super.key, required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => EmptyState(
      icon: Icons.cloud_off_rounded, title: message, action: FilledButton.icon(onPressed: onRetry, icon: const Icon(Icons.refresh), label: Text(AppLocalizations.of(context).retry)));
}

class OfflineBanner extends StatelessWidget {
  const OfflineBanner({super.key});
  @override
  Widget build(BuildContext context) {
    final (fg, bg) = context.tones.of(Tone.amber);
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(12)),
      child: Row(children: [Icon(Icons.wifi_off_rounded, size: 18, color: fg), const SizedBox(width: 8), Expanded(child: Text(AppLocalizations.of(context).offlineBanner, style: TextStyle(color: fg, fontWeight: FontWeight.w700, fontSize: 13)))]),
    );
  }
}

/// Horizontal moisture bar with the critical level marked (spec 10: "θ% gauge with θ_crit marker").
class MoistureGauge extends StatelessWidget {
  const MoistureGauge({super.key, required this.value, this.crit, this.target = 90, this.height = 12});
  final double? value, crit;
  final double target;
  final double height;

  @override
  Widget build(BuildContext context) {
    final tones = context.tones;
    final v = (value ?? 0).clamp(0, 100) / 100;
    final below = value != null && crit != null && value! <= crit!;
    final color = value == null ? tones.gray : (below ? tones.red : (crit != null && value! <= crit! + 10 ? tones.amber : forest));
    return LayoutBuilder(builder: (context, c) {
      final w = c.maxWidth;
      return SizedBox(
        height: height + 10,
        child: Stack(clipBehavior: Clip.none, children: [
          Positioned(top: 5, left: 0, right: 0, child: Container(height: height, decoration: BoxDecoration(color: tones.grayBg, borderRadius: BorderRadius.circular(99)))),
          PositionedDirectional(top: 5, start: 0, child: AnimatedContainer(duration: const Duration(milliseconds: 400), width: w * v, height: height, decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(99)))),
          if (crit != null)
            PositionedDirectional(top: 0, start: (w * crit!.clamp(0, 100) / 100) - 1.5, child: Container(width: 3, height: height + 10, decoration: BoxDecoration(color: tones.red, borderRadius: BorderRadius.circular(2)))),
        ]),
      );
    });
  }
}

void showSnack(BuildContext context, String message, {bool error = false}) {
  final tones = context.tones;
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message, style: const TextStyle(fontWeight: FontWeight.w700)), backgroundColor: error ? tones.red.withValues(alpha: .95) : null));
}
