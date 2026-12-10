import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/api/api_exception.dart';
import '../../core/format.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../core/ui/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../farms/models.dart';
import '../farms/providers.dart';
import 'decision_ui.dart';

/// Add / edit a zone: crop picker from the FAO catalogue (Arabic names), planting date, soil with a plain-language explanation, area, emitters.
class ZoneFormScreen extends ConsumerStatefulWidget {
  const ZoneFormScreen({super.key, required this.farmId, this.zoneId});
  final String farmId;
  final String? zoneId;
  @override
  ConsumerState<ZoneFormScreen> createState() => _ZoneFormScreenState();
}

class _ZoneFormScreenState extends ConsumerState<ZoneFormScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController(), _area = TextEditingController(), _emitters = TextEditingController(), _lph = TextEditingController(), _maxMin = TextEditingController(text: '60');
  Crop? crop;
  String soil = 'medium', method = 'drip';
  DateTime? planting;
  bool busy = false, loaded = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (widget.zoneId == null || loaded) return;
    final z = ref.read(zonesProvider(widget.farmId)).valueOrNull?.where((x) => x.id == widget.zoneId).firstOrNull;
    if (z != null) {
      loaded = true;
      _name.text = z.name;
      _area.text = z.areaM2.toString().replaceAll(RegExp(r'\.0$'), '');
      _emitters.text = z.emittersCount?.toString() ?? '';
      _lph.text = z.emitterLph?.toString().replaceAll(RegExp(r'\.0$'), '') ?? '';
      _maxMin.text = z.maxRuntimeMin.toString();
      crop = z.crop;
      soil = z.soilType;
      method = z.irrigationMethod;
      planting = z.plantingDate;
    }
  }

  double? _num(TextEditingController c) => double.tryParse(c.text.trim());

  Future<void> _save() async {
    final t = AppLocalizations.of(context);
    if (!_form.currentState!.validate()) return;
    if (crop == null) {
      showSnack(context, t.chooseCrop, error: true);
      return;
    }
    setState(() => busy = true);
    final body = {
      'name': _name.text.trim(), 'crop_id': crop!.id, 'area_m2': _num(_area), 'soil_type': soil, 'irrigation_method': method,
      'planting_date': planting == null ? null : '${planting!.year}-${two(planting!.month)}-${two(planting!.day)}',
      if (_emitters.text.trim().isNotEmpty) 'emitters_count': int.parse(_emitters.text.trim()),
      if (_lph.text.trim().isNotEmpty) 'emitter_lph': _num(_lph),
      'max_runtime_min': int.tryParse(_maxMin.text.trim()) ?? 60,
    };
    try {
      final api = ref.read(apiProvider);
      if (widget.zoneId == null) {
        await api.createZone(widget.farmId, body);
      } else {
        await api.updateZone(widget.zoneId!, body);
      }
      await ref.read(zonesProvider(widget.farmId).notifier).refresh();
      if (mounted) context.pop();
    } catch (e) {
      if (mounted) {
        showSnack(context, ApiException.from(e).message(t), error: true);
        setState(() => busy = false);
      }
    }
  }

  String? _pos(String? v, {bool optional = false}) {
    final t = AppLocalizations.of(context);
    if ((v ?? '').trim().isEmpty) return optional ? null : t.required;
    return (double.tryParse(v!.trim()) ?? 0) > 0 ? null : t.invalidNumber;
  }

  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    final ar = Localizations.localeOf(context).languageCode == 'ar';
    final tones = context.tones;
    final soils = ref.watch(soilTypesProvider).valueOrNull ?? [SoilType(code: 'fine', nameAr: '', nameEn: ''), SoilType(code: 'medium', nameAr: '', nameEn: ''), SoilType(code: 'coarse', nameAr: '', nameEn: '')];
    return Scaffold(
      appBar: AppBar(title: Text(widget.zoneId == null ? t.addZone : t.editZone)),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          TextFormField(controller: _name, decoration: InputDecoration(labelText: t.zoneName), validator: (v) => (v ?? '').trim().isEmpty ? t.required : null),
          const SizedBox(height: 14),
          QCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
            onTap: () async {
              final c = await showModalBottomSheet<Crop>(context: context, isScrollControlled: true, showDragHandle: true, builder: (_) => const _CropPicker());
              if (c != null) setState(() => crop = c);
            },
            child: Row(children: [
              const ToneIcon(Icons.grass_rounded, size: 40),
              const SizedBox(width: 12),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(t.crop, style: TextStyle(color: tones.muted, fontSize: 12)), Text(crop?.name(ar) ?? t.chooseCrop, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))])),
              Icon(Icons.chevron_right_rounded, color: tones.muted),
            ]),
          ),
          const SizedBox(height: 14),
          InkWell(
            borderRadius: BorderRadius.circular(12),
            onTap: () async {
              final d = await showDatePicker(context: context, initialDate: planting ?? DateTime.now(), firstDate: DateTime(2015), lastDate: DateTime.now().add(const Duration(days: 365)));
              if (d != null) setState(() => planting = d);
            },
            child: InputDecorator(decoration: InputDecoration(labelText: t.plantingDate, suffixIcon: const Icon(Icons.calendar_today_outlined)), child: Text(planting == null ? '—' : '${planting!.year}-${two(planting!.month)}-${two(planting!.day)}')),
          ),
          const SizedBox(height: 14),
          TextFormField(controller: _area, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: t.areaM2), validator: _pos),
          const SizedBox(height: 18),
          Text(t.soilType, style: const TextStyle(fontWeight: FontWeight.w800)),
          const SizedBox(height: 8),
          RadioGroup<String>(
            groupValue: soil,
            onChanged: (v) => setState(() => soil = v!),
            child: Column(children: [for (final s in soils) RadioListTile<String>(value: s.code, title: Text(soilLabel(t, s.code)), dense: true, contentPadding: EdgeInsets.zero, activeColor: forest)]),
          ),
          const SizedBox(height: 10),
          DropdownButtonFormField<String>(initialValue: method, decoration: InputDecoration(labelText: t.irrigationMethod), items: [for (final m in ['drip', 'sprinkler', 'surface']) DropdownMenuItem(value: m, child: Text(methodLabel(t, m)))], onChanged: (v) => setState(() => method = v!)),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(child: TextFormField(controller: _emitters, keyboardType: TextInputType.number, decoration: InputDecoration(labelText: t.emittersCount), validator: (v) => _pos(v, optional: true))),
            const SizedBox(width: 12),
            Expanded(child: TextFormField(controller: _lph, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: t.emitterLph), validator: (v) => _pos(v, optional: true))),
          ]),
          const SizedBox(height: 24),
          FilledButton(onPressed: busy ? null : _save, child: busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white)) : Text(t.save)),
        ]),
      ),
    );
  }
}

class _CropPicker extends ConsumerStatefulWidget {
  const _CropPicker();
  @override
  ConsumerState<_CropPicker> createState() => _CropPickerState();
}

class _CropPickerState extends ConsumerState<_CropPicker> {
  String q = '';
  @override
  Widget build(BuildContext context) {
    final t = AppLocalizations.of(context);
    final ar = Localizations.localeOf(context).languageCode == 'ar';
    final crops = ref.watch(cropsProvider);
    return SizedBox(
      height: MediaQuery.of(context).size.height * .8,
      child: Column(children: [
        Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 8), child: TextField(decoration: InputDecoration(hintText: t.searchCrop, prefixIcon: const Icon(Icons.search_rounded)), onChanged: (v) => setState(() => q = v.trim().toLowerCase()))),
        Expanded(
          child: crops.when(
            loading: () => const Center(child: CircularProgressIndicator()),
            error: (e, _) => ErrorState(message: ApiException.from(e).message(t), onRetry: () => ref.invalidate(cropsProvider)),
            data: (list) {
              final shown = [...list.where((c) => q.isEmpty || c.nameAr.contains(q) || c.nameEn.toLowerCase().contains(q))]..sort((a, b) => a.name(ar).compareTo(b.name(ar)));
              return ListView.builder(itemCount: shown.length, itemBuilder: (_, i) => ListTile(leading: const ToneIcon(Icons.grass_rounded, size: 38), title: Text(shown[i].name(ar), style: const TextStyle(fontWeight: FontWeight.w700)), subtitle: Text(ar ? shown[i].nameEn : shown[i].nameAr), onTap: () => Navigator.pop(context, shown[i])));
            },
          ),
        ),
        Padding(padding: const EdgeInsets.all(8), child: Text(t.cropFieldNote, style: TextStyle(color: context.tones.muted, fontSize: 11))),
      ]),
    );
  }
}
