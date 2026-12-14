import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/top_bar.dart';
import '../../core/api/api_exception.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../core/ui/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../farms/models.dart';

class MoreScreen extends ConsumerWidget {
  const MoreScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final tones = context.tones;
    final user = ref.watch(authProvider).valueOrNull?.user;
    final locale = ref.watch(localeProvider);
    final theme = ref.watch(themeProvider);
    final ar = locale.languageCode == 'ar';
    final dark = theme == ThemeMode.dark || (theme == ThemeMode.system && MediaQuery.platformBrightnessOf(context) == Brightness.dark);
    return Scaffold(
      appBar: qAppBar(context, title: t.accountAndSettings),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 28), children: [
        QCard(child: Row(children: [
          CircleAvatar(radius: 26, backgroundColor: forest, child: Text(user?.fullName.characters.firstOrNull ?? '؟', style: const TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w900))),
          const SizedBox(width: 14),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(user?.fullName ?? '', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900)), Text(user?.phone ?? user?.email ?? '', textDirection: TextDirection.ltr, style: TextStyle(color: tones.muted))])),
        ])),
        SectionTitle(t.appearance),
        _List(children: [
          _Row(Icons.language_rounded, t.language, ar ? 'العربية' : 'English', onTap: () => ref.read(localeProvider.notifier).set(ar ? 'en' : 'ar'), trailing: Pill(ar ? 'AR' : 'EN', tone: Tone.gray)),
          _Row(dark ? Icons.dark_mode_rounded : Icons.light_mode_rounded, t.darkMode, null, trailing: Switch(value: dark, activeThumbColor: forest, onChanged: (v) => ref.read(themeProvider.notifier).set(v ? ThemeMode.dark : ThemeMode.light))),
        ]),
        SectionTitle(t.security),
        _List(children: [
          _Row(Icons.lock_outline_rounded, t.changePassword, null, onTap: () => context.push('/password')),
          _Row(Icons.devices_rounded, t.activeSessions, t.sessionsHint, onTap: () => context.push('/sessions')),
        ]),
        SectionTitle(t.about),
        _List(children: [_Row(Icons.info_outline_rounded, t.appName, t.version('1.0.0'))]),
        const SizedBox(height: 20),
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(foregroundColor: tones.red, side: BorderSide(color: tones.red.withValues(alpha: .4))),
          onPressed: () async {
            final all = await showDialog<bool?>(
                context: context,
                builder: (c) => AlertDialog(title: Text(t.logout), content: Text(t.logoutConfirm), actions: [
                      TextButton(onPressed: () => Navigator.pop(c), child: Text(t.cancel)),
                      TextButton(onPressed: () => Navigator.pop(c, true), child: Text(t.logoutAll)),
                      FilledButton(onPressed: () => Navigator.pop(c, false), child: Text(t.logout)),
                    ]));
            if (all != null) await ref.read(authProvider.notifier).logout(all: all);
          },
          icon: const Icon(Icons.logout_rounded),
          label: Text(t.logout),
        ),
      ]),
    );
  }
}

class _List extends StatelessWidget {
  const _List({required this.children});
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => QCard(padding: EdgeInsets.zero, child: Column(children: [for (var i = 0; i < children.length; i++) ...[if (i > 0) const Divider(), children[i]]]));
}

class _Row extends StatelessWidget {
  const _Row(this.icon, this.title, this.subtitle, {this.onTap, this.trailing});
  final IconData icon;
  final String title;
  final String? subtitle;
  final VoidCallback? onTap;
  final Widget? trailing;
  @override
  Widget build(BuildContext context) => ListTile(
        onTap: onTap, leading: ToneIcon(icon, size: 40), title: Text(title, style: const TextStyle(fontWeight: FontWeight.w800)),
        subtitle: subtitle == null ? null : Text(subtitle!), trailing: trailing ?? (onTap != null ? const Icon(Icons.chevron_right_rounded) : null));
}

class PasswordScreen extends ConsumerStatefulWidget {
  const PasswordScreen({super.key});
  @override
  ConsumerState<PasswordScreen> createState() => _PasswordScreenState();
}

class _PasswordScreenState extends ConsumerState<PasswordScreen> {
  final _form = GlobalKey<FormState>();
  final _cur = TextEditingController(), _new = TextEditingController();
  bool busy = false;

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    final t = AppLocalizations.of(context);
    setState(() => busy = true);
    try {
      await ref.read(apiProvider).changePassword(_cur.text, _new.text);
      if (mounted) {
        showSnack(context, t.passwordChanged);
        context.pop();
      }
    } catch (e) {
      if (mounted) {
        showSnack(context, ApiException.from(e).message(t), error: true);
        setState(() => busy = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    return Scaffold(
      appBar: qAppBar(context, title: t.changePassword),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          TextFormField(controller: _cur, obscureText: true, decoration: InputDecoration(labelText: t.currentPassword), validator: (v) => (v ?? '').isEmpty ? t.passwordRequired : null),
          const SizedBox(height: 14),
          TextFormField(controller: _new, obscureText: true, decoration: InputDecoration(labelText: t.newPassword), validator: (v) => (v ?? '').length < 8 ? t.errWeakPassword : null),
          const SizedBox(height: 24),
          FilledButton(onPressed: busy ? null : _save, child: busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white)) : Text(t.save)),
        ]),
      ),
    );
  }
}

final _sessionsProvider = FutureProvider.autoDispose<List<SessionInfo>>((ref) => ref.read(apiProvider).sessions());

class SessionsScreen extends ConsumerWidget {
  const SessionsScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final ar = Localizations.localeOf(context).languageCode == 'ar';
    final s = ref.watch(_sessionsProvider);
    return Scaffold(
      appBar: qAppBar(context, title: t.activeSessions),
      body: s.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorState(message: ApiException.from(e).message(t), onRetry: () => ref.invalidate(_sessionsProvider)),
        data: (list) => ListView(padding: const EdgeInsets.all(16), children: [
          Text(t.sessionsHint, style: TextStyle(color: context.tones.muted)),
          const SizedBox(height: 12),
          for (final x in list)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: QCard(child: Row(children: [
                ToneIcon(x.current ? Icons.smartphone_rounded : Icons.devices_other_rounded, tone: x.current ? Tone.green : Tone.gray),
                const SizedBox(width: 12),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(_agent(x.userAgent), style: const TextStyle(fontWeight: FontWeight.w800), maxLines: 1, overflow: TextOverflow.ellipsis),
                  Text('${x.ip ?? ''}${x.createdAt == null ? '' : ' · ${fmtDateTime(x.createdAt!, ar)}'}', style: TextStyle(color: context.tones.muted, fontSize: 12)),
                ])),
                if (x.current) Pill(t.thisDevice) else TextButton(onPressed: () async { await ref.read(apiProvider).revokeSession(x.id); ref.invalidate(_sessionsProvider); }, child: Text(t.revoke, style: TextStyle(color: context.tones.red, fontWeight: FontWeight.w800))),
              ])),
            ),
        ]),
      ),
    );
  }

  String _agent(String? ua) {
    if (ua == null || ua.isEmpty) return '—';
    final m = RegExp(r'(Dart|Chrome|Safari|Firefox|okhttp|CFNetwork)[/ ]?[\d.]*').firstMatch(ua);
    return m?.group(0) ?? ua;
  }
}
