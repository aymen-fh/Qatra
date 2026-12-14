import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/api_exception.dart';
import '../../core/theme.dart';
import '../../core/ui/widgets.dart';
import '../../l10n/app_localizations.dart';
import 'auth_controller.dart';
import 'phone_field.dart';

/// Farmer self sign-up: full name + phone number + password. The account is always a farmer account (the server decides).
class SignupScreen extends ConsumerStatefulWidget {
  const SignupScreen({super.key});
  @override
  ConsumerState<SignupScreen> createState() => _SignupScreenState();
}

class _SignupScreenState extends ConsumerState<SignupScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController(), _phone = TextEditingController(), _pw = TextEditingController(), _pw2 = TextEditingController();
  bool shown = false, busy = false;
  String? error;

  @override
  void dispose() {
    for (final c in [_name, _phone, _pw, _pw2]) {
      c.dispose();
    }
    super.dispose();
  }

  static bool strong(String p) => p.length >= 10 && RegExp('[a-z]').hasMatch(p) && RegExp('[A-Z]').hasMatch(p) && RegExp(r'\d').hasMatch(p);

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    final t = AppLocalizations.of(context);
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await ref.read(authProvider.notifier).register(fullName: _name.text, phone: _phone.text, password: _pw.text);
      // signed in: the router leaves the auth screens by itself
    } on ApiException catch (e) {
      error = e.message(t);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    final tones = context.tones;
    InputDecoration pwDeco(String label) => InputDecoration(
          labelText: label, prefixIcon: const Icon(Icons.lock_outline_rounded),
          suffixIcon: IconButton(icon: Icon(shown ? Icons.visibility_off_outlined : Icons.visibility_outlined), onPressed: () => setState(() => shown = !shown)),
        );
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
                      Center(child: Container(width: 56, height: 56, decoration: BoxDecoration(color: forest, borderRadius: BorderRadius.circular(18)), child: const Icon(Icons.person_add_alt_1_rounded, color: Colors.white, size: 28))),
                      const SizedBox(height: 16),
                      Text(t.signupTitle, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900)),
                      const SizedBox(height: 4),
                      Text(t.signupSubtitle, style: TextStyle(color: tones.muted)),
                      const SizedBox(height: 20),
                      if (error != null)
                        Container(
                          margin: const EdgeInsets.only(bottom: 14), padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(color: tones.of(Tone.red).$2, borderRadius: BorderRadius.circular(12)),
                          child: Row(children: [Icon(Icons.error_outline_rounded, color: tones.of(Tone.red).$1, size: 20), const SizedBox(width: 10), Expanded(child: Text(error!, style: TextStyle(color: tones.of(Tone.red).$1, fontWeight: FontWeight.w700)))]),
                        ),
                      TextFormField(
                        key: const Key('full-name'), controller: _name, textInputAction: TextInputAction.next, autofillHints: const [AutofillHints.name],
                        decoration: InputDecoration(labelText: t.fullName, prefixIcon: const Icon(Icons.person_outline_rounded)),
                        validator: (v) => (v ?? '').trim().length >= 2 ? null : t.nameRequired,
                      ),
                      const SizedBox(height: 14),
                      PhoneField(controller: _phone),
                      const SizedBox(height: 14),
                      TextFormField(
                        key: const Key('password'), controller: _pw, obscureText: !shown, autofillHints: const [AutofillHints.newPassword], textInputAction: TextInputAction.next,
                        decoration: pwDeco(t.password).copyWith(helperText: t.passwordRules, helperMaxLines: 2),
                        validator: (v) => strong(v ?? '') ? null : t.weakPassword,
                      ),
                      const SizedBox(height: 14),
                      TextFormField(
                        key: const Key('password2'), controller: _pw2, obscureText: !shown, onFieldSubmitted: (_) => _submit(),
                        decoration: pwDeco(t.confirmPassword),
                        validator: (v) => v == _pw.text ? null : t.passwordsDontMatch,
                      ),
                      const SizedBox(height: 18),
                      FilledButton(
                        key: const Key('signup-submit'),
                        onPressed: busy ? null : _submit,
                        child: busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white)) : Text(t.createAccount),
                      ),
                      const SizedBox(height: 8),
                      Wrap(alignment: WrapAlignment.center, crossAxisAlignment: WrapCrossAlignment.center, children: [
                        Text(t.haveAccount, style: TextStyle(color: tones.muted)),
                        TextButton(onPressed: () => context.canPop() ? context.pop() : context.go('/login'), child: Text(t.signIn, style: const TextStyle(fontWeight: FontWeight.w800))),
                      ]),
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
}
