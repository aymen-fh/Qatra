import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/api_exception.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../core/ui/widgets.dart';
import '../../l10n/app_localizations.dart';
import 'auth_controller.dart';
import 'dev_skip.dart';
import 'phone_field.dart';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});
  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _form = GlobalKey<FormState>();
  final _phone = TextEditingController();
  final _password = TextEditingController();
  final _code = TextEditingController();
  bool shown = false, busy = false, recover = false;
  String? error;

  @override
  void dispose() {
    _phone.dispose();
    _password.dispose();
    _code.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() f) async {
    final t = AppLocalizations.of(context);
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await f();
    } on ApiException catch (e) {
      error = e.message(t);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    final auth = ref.read(authProvider.notifier);
    final mfa = ref.read(authProvider).valueOrNull?.mfaToken != null;
    await _run(() async {
      if (mfa) {
        await auth.verifyMfa(_code.text);
      } else {
        await auth.login(_phone.text, _password.text);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    final tones = context.tones;
    final mfa = ref.watch(authProvider).valueOrNull?.mfaToken != null;
    final ar = Localizations.localeOf(context).languageCode == 'ar';
    final title = mfa ? t.mfaTitle : t.welcomeBack;
    final subtitle = mfa ? t.mfaHint : t.loginSubtitle;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: QCard(
                padding: const EdgeInsets.all(24),
                child: Form(
                  key: _form,
                  child: AutofillGroup(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      Column(children: [
                        Container(width: 64, height: 64, decoration: BoxDecoration(color: forest, borderRadius: BorderRadius.circular(20)), child: const Icon(Icons.eco_rounded, color: Colors.white, size: 34)),
                        const SizedBox(height: 12),
                        Text(t.appName, style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w900)),
                        Text('SECURE SMART AGRICULTURE', style: TextStyle(fontSize: 10, letterSpacing: 2, color: tones.muted, fontWeight: FontWeight.w700)),
                      ]),
                      const SizedBox(height: 24),
                      Text(title, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900)),
                      const SizedBox(height: 4),
                      Text(subtitle, style: TextStyle(color: tones.muted)),
                      const SizedBox(height: 20),
                      if (recover) _banner(context, t.forgotByPhone, Tone.amber, Icons.info_outline_rounded),
                      if (error != null) _banner(context, error!, Tone.red, Icons.error_outline_rounded),
                      if (mfa)
                        TextFormField(
                          controller: _code, keyboardType: TextInputType.number, maxLength: 6, textAlign: TextAlign.center, autofocus: true,
                          style: const TextStyle(fontSize: 24, letterSpacing: 8, fontWeight: FontWeight.w800),
                          decoration: const InputDecoration(counterText: ''),
                          validator: (v) => (v ?? '').trim().length == 6 ? null : t.required,
                          onFieldSubmitted: (_) => _submit(),
                        )
                      else ...[
                        PhoneField(controller: _phone),
                        const SizedBox(height: 14),
                        TextFormField(
                          controller: _password, obscureText: !shown, autofillHints: const [AutofillHints.password], onFieldSubmitted: (_) => _submit(),
                          decoration: InputDecoration(labelText: t.password, prefixIcon: const Icon(Icons.lock_outline_rounded), suffixIcon: IconButton(icon: Icon(shown ? Icons.visibility_off_outlined : Icons.visibility_outlined), onPressed: () => setState(() => shown = !shown))),
                          validator: (v) => (v ?? '').isEmpty ? t.passwordRequired : null,
                        ),
                        Align(alignment: AlignmentDirectional.centerEnd, child: TextButton(onPressed: () => setState(() { recover = true; error = null; }), child: Text(t.forgotPassword))),
                      ],
                      const SizedBox(height: 8),
                      FilledButton(
                        onPressed: busy ? null : _submit,
                        child: busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white)) : Text(mfa ? t.verify : t.signIn),
                      ),
                      if (mfa)
                        TextButton(onPressed: () { ref.read(authProvider.notifier).cancelMfa(); setState(() => error = null); }, child: Text(t.backToSignIn))
                      else ...[
                        const SizedBox(height: 10),
                        Wrap(alignment: WrapAlignment.center, crossAxisAlignment: WrapCrossAlignment.center, children: [
                          Text(t.noAccount, style: TextStyle(color: tones.muted)),
                          TextButton(key: const Key('go-signup'), onPressed: () => context.push('/signup'), child: Text(t.createAccount, style: const TextStyle(fontWeight: FontWeight.w800))),
                        ]),
                        if (DevSkip.enabled) ...[
                          const SizedBox(height: 4),
                          OutlinedButton.icon(
                            key: const Key('dev-skip'),
                            onPressed: busy ? null : () => _run(() => ref.read(authProvider.notifier).login(DevSkip.phone, DevSkip.password)),
                            icon: const Icon(Icons.fast_forward_rounded), label: Text(t.skipLogin),
                          ),
                        ],
                      ],
                      const SizedBox(height: 12),
                      Center(child: TextButton.icon(onPressed: () => ref.read(localeProvider.notifier).set(ar ? 'en' : 'ar'), icon: const Icon(Icons.language_rounded, size: 18), label: Text(ar ? 'English' : 'العربية'))),
                      Row(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(Icons.shield_outlined, size: 14, color: tones.muted), const SizedBox(width: 6), Flexible(child: Text(t.secureNote, style: TextStyle(color: tones.muted, fontSize: 12)))]),
                    ]),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _banner(BuildContext context, String text, Tone tone, IconData icon) {
    final (fg, bg) = context.tones.of(tone);
    return Container(
      margin: const EdgeInsets.only(bottom: 14),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(12)),
      child: Row(children: [Icon(icon, color: fg, size: 20), const SizedBox(width: 10), Expanded(child: Text(text, style: TextStyle(color: fg, fontWeight: FontWeight.w700)))]),
    );
  }
}
