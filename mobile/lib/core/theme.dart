import 'package:flutter/material.dart';

/// Colour tokens copied from the design prototype (`mobile/_prototype/index.css`): forest green primary, blue for water, amber/red/purple tones.
@immutable
class Tones extends ThemeExtension<Tones> {
  const Tones({required this.green, required this.greenBg, required this.blue, required this.blueBg, required this.amber, required this.amberBg,
    required this.red, required this.redBg, required this.purple, required this.purpleBg, required this.gray, required this.grayBg, required this.line, required this.muted, required this.sunken});
  final Color green, greenBg, blue, blueBg, amber, amberBg, red, redBg, purple, purpleBg, gray, grayBg, line, muted, sunken;

  static const light = Tones(
      green: Color(0xFF0D6847), greenBg: Color(0xFFE6F5EE), blue: Color(0xFF2877D4), blueBg: Color(0xFFEAF3FC), amber: Color(0xFFA96800), amberBg: Color(0xFFFFF4DC),
      red: Color(0xFFD74747), redBg: Color(0xFFFEECEC), purple: Color(0xFF7259C7), purpleBg: Color(0xFFF0EDFB), gray: Color(0xFF64736C), grayBg: Color(0xFFF0F3F1),
      line: Color(0xFFE3EAE6), muted: Color(0xFF687770), sunken: Color(0xFFF7FAF8));
  static const dark = Tones(
      green: Color(0xFF83DCAF), greenBg: Color(0xFF173E2D), blue: Color(0xFF8BC1FF), blueBg: Color(0xFF193851), amber: Color(0xFFF0C16B), amberBg: Color(0xFF3D311B),
      red: Color(0xFFFFABAB), redBg: Color(0xFF452727), purple: Color(0xFFC0AFF2), purpleBg: Color(0xFF302945), gray: Color(0xFFB8CBBF), grayBg: Color(0xFF263B2F),
      line: Color(0xFF30483B), muted: Color(0xFF9AB4A6), sunken: Color(0xFF1C3027));

  @override
  Tones copyWith() => this;
  @override
  Tones lerp(ThemeExtension<Tones>? other, double t) => this;
}

extension ToneX on BuildContext {
  Tones get tones => Theme.of(this).extension<Tones>()!;
}

enum Tone { green, blue, amber, red, purple, gray }

extension ToneColors on Tones {
  (Color, Color) of(Tone t) => switch (t) {
        Tone.green => (green, greenBg),
        Tone.blue => (blue, blueBg),
        Tone.amber => (amber, amberBg),
        Tone.red => (red, redBg),
        Tone.purple => (purple, purpleBg),
        Tone.gray => (gray, grayBg),
      };
}

const forest = Color(0xFF16845B);

ThemeData buildTheme(Brightness b) {
  final dark = b == Brightness.dark;
  final tones = dark ? Tones.dark : Tones.light;
  final bg = dark ? const Color(0xFF0D1914) : const Color(0xFFF3F7F5);
  final surface = dark ? const Color(0xFF15271F) : Colors.white;
  final ink = dark ? const Color(0xFFEDF5F0) : const Color(0xFF17251F);
  final scheme = ColorScheme.fromSeed(seedColor: forest, brightness: b).copyWith(
      primary: forest, onPrimary: Colors.white, surface: surface, onSurface: ink, error: tones.red, outline: tones.line, surfaceContainerHighest: tones.sunken);
  return ThemeData(
    useMaterial3: true,
    brightness: b,
    colorScheme: scheme,
    scaffoldBackgroundColor: bg,
    extensions: [tones],
    appBarTheme: AppBarTheme(backgroundColor: bg, foregroundColor: ink, elevation: 0, scrolledUnderElevation: 0, centerTitle: false,
        titleTextStyle: TextStyle(color: ink, fontSize: 18, fontWeight: FontWeight.w800)),
    cardTheme: CardThemeData(color: surface, elevation: 0, margin: EdgeInsets.zero, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: BorderSide(color: tones.line))),
    dividerTheme: DividerThemeData(color: tones.line, space: 1, thickness: 1),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: surface,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: tones.line)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: tones.line)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: forest, width: 1.6)),
      errorBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide(color: tones.red)),
    ),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(backgroundColor: forest, foregroundColor: Colors.white, minimumSize: const Size(48, 50),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)), textStyle: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15))),
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(foregroundColor: ink, minimumSize: const Size(48, 50), side: BorderSide(color: tones.line),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)), textStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15))),
    navigationBarTheme: NavigationBarThemeData(
        backgroundColor: surface, indicatorColor: tones.greenBg, height: 68,
        labelTextStyle: WidgetStateProperty.resolveWith((s) => TextStyle(fontSize: 12, fontWeight: s.contains(WidgetState.selected) ? FontWeight.w800 : FontWeight.w600, color: s.contains(WidgetState.selected) ? tones.green : tones.muted)),
        iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(color: s.contains(WidgetState.selected) ? tones.green : tones.muted))),
    snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))),
  );
}
