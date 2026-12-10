import '../l10n/app_localizations.dart';

/// Libya is UTC+2 all year (no DST since 2013): spec says dates are shown in Africa/Tripoli. We convert explicitly so the app is correct
/// even when the phone is set to another zone, and always print Western digits (spec section 0).
DateTime tripoli(DateTime t) => t.toUtc().add(const Duration(hours: 2));

String two(int n) => n.toString().padLeft(2, '0');

String fmtTime(DateTime t) {
  final l = tripoli(t);
  return '${two(l.hour)}:${two(l.minute)}';
}

const _monthsAr = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const _monthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

String fmtDate(DateTime t, bool ar) {
  final l = tripoli(t);
  return '${l.day} ${(ar ? _monthsAr : _monthsEn)[l.month - 1]}';
}

String fmtDateTime(DateTime t, bool ar) => '${fmtDate(t, ar)} · ${fmtTime(t)}';

String fmtYmd(DateTime t) {
  final l = tripoli(t);
  return '${l.year}-${two(l.month)}-${two(l.day)}';
}

/// Day label relative to today in Tripoli time: اليوم / أمس / date.
String fmtDay(DateTime t, bool ar) {
  final now = tripoli(DateTime.now());
  final l = tripoli(t);
  final days = DateTime.utc(now.year, now.month, now.day).difference(DateTime.utc(l.year, l.month, l.day)).inDays;
  if (days == 0) return ar ? 'اليوم' : 'Today';
  if (days == 1) return ar ? 'أمس' : 'Yesterday';
  return fmtDate(t, ar);
}

String fmtNum(num? v, {int decimals = 0}) {
  if (v == null) return '—';
  final s = v.toStringAsFixed(decimals);
  final parts = s.split('.');
  final intPart = parts[0].replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');
  return parts.length > 1 && parts[1].replaceAll('0', '').isNotEmpty ? '$intPart.${parts[1]}' : intPart;
}

String ago(AppLocalizations t, DateTime? when, [DateTime? now]) {
  if (when == null) return t.noDataYet;
  final s = (now ?? DateTime.now()).difference(when).inSeconds;
  if (s < 10) return t.justNow;
  if (s < 60) return t.secondsAgo(s);
  if (s < 3600) return t.minutesAgo(s ~/ 60);
  if (s < 86400) return t.hoursAgo(s ~/ 3600);
  return t.daysAgo(s ~/ 86400);
}

/// Wraps a left-to-right run (numbers with units) in Unicode isolates so it keeps its order inside Arabic text.
String ltr(String s) => '\u2066$s\u2069';

String fmtArea(double? m2) => ltr('${fmtNum(m2)} m²');
