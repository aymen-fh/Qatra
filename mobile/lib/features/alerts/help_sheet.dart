import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api/api_exception.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../l10n/app_localizations.dart';
import '../farms/models.dart';

/// Three steps for a farmer who does not understand a notification: 1) plain explanation, 2) ask a question (AI helper), 3) contact the admin.
Future<void> showHelpSheet(BuildContext context, NotificationItem n) => showModalBottomSheet<void>(
      context: context, isScrollControlled: true, useSafeArea: true, showDragHandle: true,
      builder: (_) => Padding(padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom), child: HelpSheet(item: n)),
    );

enum _Step { explain, ask, answer, admin, sent }

class HelpSheet extends ConsumerStatefulWidget {
  const HelpSheet({super.key, required this.item});
  final NotificationItem item;
  @override
  ConsumerState<HelpSheet> createState() => _HelpSheetState();
}

class _HelpSheetState extends ConsumerState<HelpSheet> {
  _Step step = _Step.explain;
  ({String what, List<String> steps})? guide;
  String? error, answer;
  bool ai = false, busy = false, gotAnswer = false;
  final q = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    q.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() f) async {
    setState(() { busy = true; error = null; });
    try {
      await f();
    } catch (e) {
      if (mounted) setState(() => error = ApiException.from(e).message(AppLocalizations.of(context)));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _load() => _run(() async {
        final g = await ref.read(apiProvider).explain(widget.item.id);
        if (mounted) setState(() => guide = g);
      });

  Future<void> _ask(String text) async {
    if (text.trim().length < 2) return;
    await _run(() async {
      final r = await ref.read(apiProvider).ask(widget.item.id, text.trim());
      if (!mounted) return;
      setState(() { answer = r.answer; ai = r.ai; gotAnswer = gotAnswer || r.answer != null; step = r.answer == null ? _Step.admin : _Step.answer; });
    });
  }

  Future<void> _contact() => _run(() async {
        await ref.read(apiProvider).contactAdmin(widget.item.id);
        if (mounted) setState(() => step = _Step.sent);
      });

  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    final tones = context.tones;
    final big = const TextStyle(fontSize: 17, height: 1.6);
    Widget actions(List<Widget> w) => Padding(padding: const EdgeInsets.only(top: 18), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [for (final x in w) Padding(padding: const EdgeInsets.only(bottom: 10), child: x)]));
    final done = FilledButton(onPressed: () => Navigator.pop(context), child: Text(t.helpUnderstood));
    final body = switch (step) {
      _Step.explain => guide == null
          ? Center(child: Padding(padding: const EdgeInsets.all(24), child: busy ? const CircularProgressIndicator() : OutlinedButton(onPressed: _load, child: Text(t.helpFailed))))
          : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(t.helpWhatHappened, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
              const SizedBox(height: 6),
              Text(guide!.what, style: big),
              const SizedBox(height: 16),
              Text(t.helpWhatToDo, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
              const SizedBox(height: 6),
              for (final s in guide!.steps) Padding(padding: const EdgeInsets.only(bottom: 6), child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [Icon(Icons.check_circle_outline_rounded, size: 20, color: tones.green), const SizedBox(width: 8), Expanded(child: Text(s, style: big))])),
              actions([done, OutlinedButton(onPressed: () => setState(() => step = _Step.ask), child: Text(t.helpStillNot))]),
            ]),
      _Step.ask => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(t.helpAskTitle, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 8, children: [for (final s in [t.helpQuick1, t.helpQuick2, t.helpQuick3]) ActionChip(label: Text(s), onPressed: busy ? null : () => _ask(s))]),
          const SizedBox(height: 12),
          TextField(controller: q, minLines: 1, maxLines: 3, maxLength: 300, textInputAction: TextInputAction.send, onSubmitted: _ask, decoration: InputDecoration(hintText: t.helpAskHint)),
          actions([
            FilledButton.icon(onPressed: busy ? null : () => _ask(q.text), icon: busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)) : const Icon(Icons.send_rounded), label: Text(t.helpAskSend)),
            OutlinedButton(onPressed: () => setState(() => step = _Step.admin), child: Text(t.helpStillNot)),
          ]),
        ]),
      _Step.answer => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [Icon(ai ? Icons.auto_awesome_rounded : Icons.lightbulb_outline_rounded, color: tones.green), const SizedBox(width: 8), Text(ai ? t.helpAiNote : t.helpAnswer, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16))]),
          const SizedBox(height: 8),
          Text(answer ?? '', style: big),
          actions([done, OutlinedButton(onPressed: () => setState(() { step = _Step.ask; answer = null; }), child: Text(t.helpAskTitle)), OutlinedButton(onPressed: () => setState(() => step = _Step.admin), child: Text(t.helpStillNot))]),
        ]),
      _Step.admin => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(gotAnswer ? t.helpContactHint : t.helpNoAnswer, style: big),
          actions([FilledButton.icon(onPressed: busy ? null : _contact, icon: const Icon(Icons.support_agent_rounded), label: Text(t.helpContactAdmin))]),
        ]),
      _Step.sent => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [Icon(Icons.check_circle_rounded, color: tones.green), const SizedBox(width: 8), Expanded(child: Text(t.helpAdminNotified, style: big))]),
          actions([done]),
        ]),
    };
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(t.helpTitle, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
        const SizedBox(height: 10),
        Container(padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: tones.sunken, borderRadius: BorderRadius.circular(12)), child: Text(widget.item.body(Localizations.localeOf(context).languageCode == 'ar'), style: TextStyle(color: tones.muted, height: 1.5))),
        const SizedBox(height: 16),
        body,
        if (error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(error!, style: TextStyle(color: tones.red, fontWeight: FontWeight.w700))),
      ]),
    );
  }
}
