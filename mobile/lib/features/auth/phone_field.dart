import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../l10n/app_localizations.dart';

/// Accepts 09XXXXXXXX, 9XXXXXXXX, 2189XXXXXXXX, 002189… or +2189… (and Arabic-Indic digits). The server normalises it.
bool validPhone(String v) {
  final s = v.replaceAll(RegExp(r'[\s\-().]'), '').replaceAllMapped(RegExp('[٠-٩]'), (m) => '${m[0]!.codeUnitAt(0) - 0x0660}');
  return RegExp(r'^(0?9\d{8}|(\+|00)?2189\d{8}|\+[1-9]\d{7,14})$').hasMatch(s);
}

class PhoneField extends StatelessWidget {
  const PhoneField({super.key, required this.controller, this.onSubmitted});
  final TextEditingController controller;
  final ValueChanged<String>? onSubmitted;
  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    return TextFormField(
      key: const Key('phone'),
      controller: controller, keyboardType: TextInputType.phone, textInputAction: TextInputAction.next, textDirection: TextDirection.ltr,
      autofillHints: const [AutofillHints.telephoneNumber],
      inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9٠-٩+\s\-]')), LengthLimitingTextInputFormatter(20)],
      decoration: InputDecoration(labelText: t.phoneNumber, hintText: t.phoneHint, prefixIcon: const Icon(Icons.phone_iphone_rounded)),
      validator: (v) => validPhone((v ?? '').trim()) ? null : t.invalidPhone,
      onFieldSubmitted: onSubmitted,
    );
  }
}
