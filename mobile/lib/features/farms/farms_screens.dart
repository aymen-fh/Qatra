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
import '../zones/zone_card.dart';
import 'models.dart';
import 'providers.dart';

/// Tab "المزارع": list of the farmer's farms with a quick summary; tap = farm detail, button = make current.
class FarmsScreen extends ConsumerWidget {
  const FarmsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final farms = ref.watch(farmsProvider);
    final current = ref.watch(currentFarmProvider);
    return Scaffold(
      appBar: qAppBar(context, title: t.farms, actions: [IconButton(onPressed: () => context.push('/farms/new'), icon: const Icon(Icons.add_circle_outline_rounded), tooltip: t.addFarm)]),
      body: farms.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorState(message: ApiException.from(e).message(t), onRetry: () => ref.read(farmsProvider.notifier).refresh()),
        data: (list) => list.isEmpty
            ? EmptyState(icon: Icons.agriculture_rounded, title: t.noFarms, action: FilledButton.icon(onPressed: () => context.push('/farms/new'), icon: const Icon(Icons.add), label: Text(t.addFarm)))
            : RefreshIndicator(
                onRefresh: () => ref.read(farmsProvider.notifier).refresh(),
                child: ListView.separated(
                  padding: const EdgeInsets.fromLTRB(16, 4, 16, 24), itemCount: list.length, separatorBuilder: (_, _) => const SizedBox(height: 12),
                  itemBuilder: (_, i) => _FarmCard(farm: list[i], isCurrent: list[i].id == current?.id),
                ),
              ),
      ),
    );
  }
}

class _FarmCard extends ConsumerWidget {
  const _FarmCard({required this.farm, required this.isCurrent});
  final Farm farm;
  final bool isCurrent;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final tones = context.tones;
    final zones = ref.watch(zonesProvider(farm.id)).valueOrNull ?? const [];
    final soil = zones.map((z) => z.readings.soil).whereType<double>().toList();
    return QCard(
      highlight: isCurrent,
      onTap: () => context.push('/farms/${farm.id}'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const ToneIcon(Icons.agriculture_rounded),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(farm.name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
            if (farm.locationText != null) Row(children: [Icon(Icons.place_outlined, size: 14, color: tones.muted), const SizedBox(width: 4), Flexible(child: Text(farm.locationText!, style: TextStyle(color: tones.muted, fontSize: 13)))]),
          ])),
          if (isCurrent) Pill(t.currentBadge, dot: true),
        ]),
        const SizedBox(height: 14),
        Row(mainAxisAlignment: MainAxisAlignment.spaceAround, children: [
          _mini(context, t.zones, '${zones.length}'),
          _mini(context, t.soilMoisture, soil.isEmpty ? '—' : '${fmtNum(soil.reduce((a, b) => a + b) / soil.length)}%'),
          _mini(context, t.areaM2.split(' ').first, farm.areaM2 == null ? '—' : fmtNum(farm.areaM2)),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: OutlinedButton(onPressed: () => context.push('/farms/${farm.id}'), child: Text(t.farmDetails))),
          if (!isCurrent) ...[const SizedBox(width: 10), Expanded(child: FilledButton.icon(onPressed: () { ref.read(selectedFarmIdProvider.notifier).select(farm.id); showSnack(context, t.currentBadge); }, icon: const Icon(Icons.check_rounded), label: Text(t.setCurrent)))],
        ]),
      ]),
    );
  }

  Widget _mini(BuildContext context, String k, String v) => Column(children: [Text(v, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900)), Text(k, style: TextStyle(color: context.tones.muted, fontSize: 12))]);
}

class FarmDetailScreen extends ConsumerWidget {
  const FarmDetailScreen({super.key, required this.farmId});
  final String farmId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = AppLocalizations.of(context);
    final farm = ref.watch(farmsProvider).valueOrNull?.where((f) => f.id == farmId).firstOrNull;
    final zones = ref.watch(zonesProvider(farmId));
    return Scaffold(
      appBar: qAppBar(context, title: farm?.name ?? t.farmDetails, actions: [
        if (farm != null)
          PopupMenuButton<String>(onSelected: (v) async {
            if (v == 'edit') context.push('/farms/$farmId/edit');
            if (v == 'delete') {
              final ok = await showDialog<bool>(context: context, builder: (c) => AlertDialog(title: Text(t.deleteFarmTitle), content: Text(t.deleteFarmText), actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: Text(t.cancel)), TextButton(onPressed: () => Navigator.pop(c, true), child: Text(t.delete, style: TextStyle(color: c.tones.red)))]));
              if (ok != true) return;
              try {
                await ref.read(apiProvider).deleteFarm(farmId);
                await ref.read(farmsProvider.notifier).refresh();
                if (context.mounted) context.pop();
              } catch (e) {
                if (context.mounted) showSnack(context, ApiException.from(e).message(t), error: true);
              }
            }
          }, itemBuilder: (_) => [PopupMenuItem(value: 'edit', child: Text(t.edit)), PopupMenuItem(value: 'delete', child: Text(t.delete))]),
      ]),
      floatingActionButton: FloatingActionButton.extended(onPressed: () => context.push('/farms/$farmId/zones/new'), icon: const Icon(Icons.add), label: Text(t.addZone), backgroundColor: forest, foregroundColor: Colors.white),
      body: zones.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorState(message: ApiException.from(e).message(t), onRetry: () => ref.invalidate(zonesProvider(farmId))),
        data: (list) => RefreshIndicator(
          onRefresh: () => ref.read(zonesProvider(farmId).notifier).refresh(),
          child: list.isEmpty
              ? ListView(children: [SizedBox(height: 300, child: EmptyState(icon: Icons.grass_rounded, title: t.noZones))])
              : ListView.separated(padding: const EdgeInsets.fromLTRB(16, 4, 16, 96), itemCount: list.length, separatorBuilder: (_, _) => const SizedBox(height: 12), itemBuilder: (_, i) => ZoneCard(zone: list[i])),
        ),
      ),
    );
  }
}

class FarmFormScreen extends ConsumerStatefulWidget {
  const FarmFormScreen({super.key, this.farmId});
  final String? farmId;
  @override
  ConsumerState<FarmFormScreen> createState() => _FarmFormScreenState();
}

class _FarmFormScreenState extends ConsumerState<FarmFormScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController(), _place = TextEditingController(), _area = TextEditingController();
  String? soil;
  bool busy = false, loaded = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final f = widget.farmId == null || loaded ? null : ref.read(farmsProvider).valueOrNull?.where((x) => x.id == widget.farmId).firstOrNull;
    if (f != null) {
      loaded = true;
      _name.text = f.name;
      _place.text = f.locationText ?? '';
      _area.text = f.areaM2 == null ? '' : fmtNum(f.areaM2).replaceAll(',', '');
      soil = f.defaultSoilType;
    }
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    final t = AppLocalizations.of(context);
    setState(() => busy = true);
    final body = {'name': _name.text.trim(), 'location_text': _place.text.trim().isEmpty ? null : _place.text.trim(), 'area_m2': _area.text.trim().isEmpty ? null : double.parse(_area.text.trim()), 'default_soil_type': soil};
    try {
      final api = ref.read(apiProvider);
      final f = widget.farmId == null ? await api.createFarm(body) : await api.updateFarm(widget.farmId!, body);
      await ref.read(farmsProvider.notifier).refresh();
      if (widget.farmId == null) ref.read(selectedFarmIdProvider.notifier).select(f.id);
      if (mounted) context.pop();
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
    final ar = Localizations.localeOf(context).languageCode == 'ar';
    final soils = ref.watch(soilTypesProvider).valueOrNull ?? const <SoilType>[];
    return Scaffold(
      appBar: qAppBar(context, title: widget.farmId == null ? t.addFarm : t.editFarm),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          TextFormField(controller: _name, decoration: InputDecoration(labelText: t.farmName), validator: (v) => (v ?? '').trim().isEmpty ? t.required : null),
          const SizedBox(height: 14),
          TextFormField(controller: _place, decoration: InputDecoration(labelText: t.location)),
          const SizedBox(height: 14),
          TextFormField(controller: _area, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: InputDecoration(labelText: t.areaM2), validator: (v) => (v ?? '').trim().isEmpty || (double.tryParse(v!.trim()) ?? 0) > 0 ? null : t.invalidNumber),
          const SizedBox(height: 14),
          DropdownButtonFormField<String>(initialValue: soil, decoration: InputDecoration(labelText: t.defaultSoil), items: [for (final s in soils) DropdownMenuItem(value: s.code, child: Text(ar ? s.nameAr : s.nameEn))], onChanged: (v) => setState(() => soil = v)),
          const SizedBox(height: 24),
          FilledButton(onPressed: busy ? null : _save, child: busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white)) : Text(t.save)),
        ]),
      ),
    );
  }
}
