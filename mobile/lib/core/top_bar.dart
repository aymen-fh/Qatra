import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../features/farms/providers.dart';
import '../l10n/app_localizations.dart';
import 'theme.dart';

/// The one top bar of the app: the Qatra logo at the start (right in Arabic) takes you home from anywhere, the notifications bell
/// at the end (left in Arabic) shows the unread count and opens the notifications from anywhere. Pushed screens keep their back arrow
/// next to the logo.
PreferredSizeWidget qAppBar(BuildContext context, {String? title, Widget? titleWidget, List<Widget> actions = const [], bool bell = true}) {
  final canPop = GoRouter.maybeOf(context)?.canPop() ?? Navigator.of(context).canPop();
  return AppBar(
    automaticallyImplyLeading: false,
    leadingWidth: canPop ? 104 : 62,
    leading: Row(mainAxisSize: MainAxisSize.min, children: [
      if (canPop) const BackButton() else const SizedBox(width: 14),
      const LogoButton(),
    ]),
    titleSpacing: 6,
    title: titleWidget ?? (title == null ? null : Text(title, maxLines: 1, overflow: TextOverflow.ellipsis)),
    actions: [...actions, if (bell) const BellButton(), const SizedBox(width: 8)],
  );
}

class LogoButton extends StatelessWidget {
  const LogoButton({super.key});
  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    return Tooltip(
      message: t.home,
      child: InkWell(
        key: const Key('logo-home'),
        borderRadius: BorderRadius.circular(12),
        onTap: () => context.go('/'),
        child: Container(width: 40, height: 40, decoration: BoxDecoration(color: forest, borderRadius: BorderRadius.circular(12)), child: const Icon(Icons.eco_rounded, color: Colors.white, size: 22)),
      ),
    );
  }
}

class BellButton extends ConsumerWidget {
  const BellButton({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final unread = ref.watch(notificationsProvider).valueOrNull?.unread ?? 0;
    final here = GoRouterState.of(context).matchedLocation == '/alerts';
    return IconButton(
      key: const Key('bell'),
      tooltip: t.alerts,
      onPressed: here ? null : () => context.push('/alerts'),
      icon: Badge(
        isLabelVisible: unread > 0,
        label: Text(unread > 99 ? '99+' : '$unread', key: const Key('bell-count')),
        backgroundColor: const Color(0xFFE5484D),
        child: Icon(unread > 0 ? Icons.notifications_active_rounded : Icons.notifications_none_rounded, size: 27),
      ),
    );
  }
}
