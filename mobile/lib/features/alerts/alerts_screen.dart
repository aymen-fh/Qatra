import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/top_bar.dart';
import '../../core/api/api_exception.dart';
import '../../core/format.dart';
import '../../core/theme.dart';
import '../../core/ui/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../farms/providers.dart';
import 'help_sheet.dart';

/// Tab "التنبيهات": irrigation + security notifications with category filter; tapping marks it read and deep-links to its zone.
class AlertsScreen extends ConsumerStatefulWidget {
  const AlertsScreen({super.key});
  @override
  ConsumerState<AlertsScreen> createState() => _AlertsScreenState();
}

class _AlertsScreenState extends ConsumerState<AlertsScreen> {
  String filter = 'all';

  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    final ar = Localizations.localeOf(context).languageCode == 'ar';
    final n = ref.watch(notificationsProvider);
    final farm = ref.watch(currentFarmProvider);
    return Scaffold(
      appBar: qAppBar(context, title: t.alertCenter, actions: [
        if ((n.valueOrNull?.unread ?? 0) > 0) IconButton(key: const Key('mark-all-read'), tooltip: t.markAllRead, onPressed: () => ref.read(notificationsProvider.notifier).markAllRead(), icon: const Icon(Icons.done_all_rounded))
        else if (n.hasValue) Padding(padding: const EdgeInsetsDirectional.only(end: 16), child: Pill(t.allRead, tone: Tone.gray)),
      ]),
      body: n.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorState(message: ApiException.from(e).message(t), onRetry: () => ref.read(notificationsProvider.notifier).refresh()),
        data: (d) {
          final cats = [('all', t.filterAll), ('agri', t.filterAgri), ('system', t.filterSystem), ('security', t.filterSecurity)];
          final shown = d.items.where((x) => filter == 'all' || x.category == filter).toList();
          return Column(children: [
            SizedBox(
              height: 48,
              child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 16), children: [
                for (final c in cats)
                  Padding(
                    padding: const EdgeInsetsDirectional.only(end: 8),
                    child: ChoiceChip(
                      label: Text('${c.$2}${d.items.where((x) => x.unread && (c.$1 == 'all' || x.category == c.$1)).isEmpty ? '' : ' (${d.items.where((x) => x.unread && (c.$1 == 'all' || x.category == c.$1)).length})'}'),
                      selected: filter == c.$1,
                      onSelected: (_) => setState(() => filter = c.$1),
                    ),
                  ),
              ]),
            ),
            Expanded(
              child: RefreshIndicator(
                onRefresh: () => ref.read(notificationsProvider.notifier).refresh(),
                child: shown.isEmpty
                    ? ListView(children: [SizedBox(height: 320, child: EmptyState(icon: Icons.notifications_none_rounded, title: t.noAlerts, text: t.noAlertsText))])
                    : ListView.separated(
                        padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), itemCount: shown.length, separatorBuilder: (_, _) => const SizedBox(height: 10),
                        itemBuilder: (_, i) {
                          final x = shown[i];
                          final (icon, tone) = switch (x.category) { 'security' => (Icons.shield_outlined, Tone.red), 'system' => (Icons.memory_rounded, Tone.amber), _ => (Icons.water_drop_outlined, Tone.green) };
                          return QCard(
                            padding: const EdgeInsets.all(14),
                            onTap: () {
                              ref.read(notificationsProvider.notifier).markRead(x);
                              final zone = x.data?['zone_id'] as String?;
                              if (zone != null && farm != null) context.push('/zones/$zone?farm=${farm.id}');
                            },
                            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Stack(clipBehavior: Clip.none, children: [ToneIcon(icon, tone: tone), if (x.unread) PositionedDirectional(top: -2, end: -2, child: Container(width: 12, height: 12, decoration: BoxDecoration(color: context.tones.red, shape: BoxShape.circle, border: Border.all(color: Theme.of(context).cardTheme.color ?? Colors.white, width: 2))))]),
                              const SizedBox(width: 12),
                              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                Text(x.title(ar), style: TextStyle(fontWeight: x.unread ? FontWeight.w900 : FontWeight.w700, fontSize: 15)),
                                const SizedBox(height: 2),
                                Text(x.body(ar), style: TextStyle(color: context.tones.muted, height: 1.4)),
                                if (x.createdAt != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text('${fmtDay(x.createdAt!, ar)} · ${fmtTime(x.createdAt!)}', style: TextStyle(color: context.tones.muted, fontSize: 12))),
                                Align(alignment: AlignmentDirectional.centerStart, child: TextButton.icon(style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(0, 36), tapTargetSize: MaterialTapTargetSize.shrinkWrap), onPressed: () => showHelpSheet(context, x), icon: const Icon(Icons.help_outline_rounded, size: 18), label: Text(t.helpDidntUnderstand))),
                              ])),
                            ]),
                          );
                        },
                      ),
              ),
            ),
          ]);
        },
      ),
    );
  }
}
