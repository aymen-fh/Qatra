import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'core/floating_nav.dart';
import 'features/alerts/alerts_screen.dart';
import 'features/auth/auth_controller.dart';
import 'features/auth/login_screen.dart';
import 'features/auth/signup_screen.dart';
import 'features/farms/farms_screens.dart';
import 'features/farms/home_screen.dart';
import 'features/farms/providers.dart';
import 'features/irrigation/irrigation_screen.dart';
import 'features/more/more_screens.dart';
import 'features/zones/zone_detail_screen.dart';
import 'features/zones/zone_form_screen.dart';
import 'l10n/app_localizations.dart';

final _rootKey = GlobalKey<NavigatorState>();

/// Router rebuilds its redirect when the auth state changes: signed-out users can only see /login, signed-in users never see it.
final routerProvider = Provider<GoRouter>((ref) {
  final refresh = ValueNotifier(0);
  ref.listen(authProvider, (_, _) => refresh.value++);
  ref.onDispose(refresh.dispose);

  String? farmOf(GoRouterState s) => s.uri.queryParameters['farm'];

  return GoRouter(
    navigatorKey: _rootKey,
    initialLocation: '/',
    refreshListenable: refresh,
    redirect: (context, state) {
      final auth = ref.read(authProvider);
      if (auth.isLoading) return state.matchedLocation == '/splash' ? null : '/splash';
      final signedIn = auth.valueOrNull?.authenticated ?? false;
      final atLogin = state.matchedLocation == '/login' || state.matchedLocation == '/signup';
      if (!signedIn) return atLogin ? null : '/login';
      if (atLogin || state.matchedLocation == '/splash') return '/';
      return null;
    },
    routes: [
      GoRoute(path: '/splash', builder: (_, _) => const Scaffold(body: Center(child: CircularProgressIndicator()))),
      GoRoute(path: '/login', builder: (_, _) => const LoginScreen()),
      GoRoute(path: '/signup', builder: (_, _) => const SignupScreen()),
      StatefulShellRoute.indexedStack(
        builder: (context, state, shell) => _Shell(shell: shell),
        branches: [
          StatefulShellBranch(routes: [GoRoute(path: '/', builder: (_, _) => const HomeScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/farms', builder: (_, _) => const FarmsScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/irrigation', builder: (_, _) => const IrrigationScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/more', builder: (_, _) => const MoreScreen())]),
        ],
      ),
      GoRoute(parentNavigatorKey: _rootKey, path: '/alerts', builder: (_, _) => const AlertsScreen()),
      GoRoute(parentNavigatorKey: _rootKey, path: '/farms/new', builder: (_, _) => const FarmFormScreen()),
      GoRoute(parentNavigatorKey: _rootKey, path: '/farms/:id', builder: (_, s) => FarmDetailScreen(farmId: s.pathParameters['id']!)),
      GoRoute(parentNavigatorKey: _rootKey, path: '/farms/:id/edit', builder: (_, s) => FarmFormScreen(farmId: s.pathParameters['id'])),
      GoRoute(parentNavigatorKey: _rootKey, path: '/farms/:id/zones/new', builder: (_, s) => ZoneFormScreen(farmId: s.pathParameters['id']!)),
      GoRoute(parentNavigatorKey: _rootKey, path: '/zones/:id', builder: (_, s) => ZoneDetailScreen(zoneId: s.pathParameters['id']!, farmId: farmOf(s) ?? '')),
      GoRoute(parentNavigatorKey: _rootKey, path: '/zones/:id/edit', builder: (_, s) => ZoneFormScreen(farmId: farmOf(s) ?? '', zoneId: s.pathParameters['id'])),
      GoRoute(parentNavigatorKey: _rootKey, path: '/usage', builder: (_, s) => UsageScreen(farmId: farmOf(s) ?? '')),
      GoRoute(parentNavigatorKey: _rootKey, path: '/password', builder: (_, _) => const PasswordScreen()),
      GoRoute(parentNavigatorKey: _rootKey, path: '/sessions', builder: (_, _) => const SessionsScreen()),
    ],
  );
});

class _Shell extends ConsumerWidget {
  const _Shell({required this.shell});
  final StatefulNavigationShell shell;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    ref.watch(liveBinderProvider); // keeps the WebSocket subscribed to the current farm/zones
    ref.watch(notificationsProvider); // keeps the unread count fresh for the bell in every top bar
    return Scaffold(
      body: shell,
      bottomNavigationBar: FloatingNavBar(
        selectedIndex: shell.currentIndex,
        onSelected: (i) => shell.goBranch(i, initialLocation: i == shell.currentIndex),
        items: [
          NavItem(icon: Icons.home_outlined, selectedIcon: Icons.home_rounded, label: t.home),
          NavItem(icon: Icons.agriculture_outlined, selectedIcon: Icons.agriculture_rounded, label: t.farms),
          NavItem(icon: Icons.water_drop_outlined, selectedIcon: Icons.water_drop_rounded, label: t.irrigation),
          NavItem(icon: Icons.menu_rounded, selectedIcon: Icons.menu_rounded, label: t.more),
        ],
      ),
    );
  }
}
