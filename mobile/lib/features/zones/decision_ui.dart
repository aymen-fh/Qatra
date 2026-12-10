import 'package:flutter/material.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../l10n/app_localizations.dart';
import '../farms/models.dart';

/// Badge text shown on a zone: لا تحتاج ري / تحتاج ري خلال X ساعات / تحتاج ري فوري (spec section 10).
String decisionLabel(AppLocalizations t, Prediction? p) {
  switch (p?.decision) {
    case Decision.noNeed:
      return t.decisionNoNeed;
    case Decision.withinHours:
      final h = p!.hoursToThreshold;
      return t.decisionWithin(h == null ? '—' : fmtNum(h < 1 ? 1 : h));
    case Decision.immediate:
      return t.decisionImmediate;
    default:
      return t.decisionUnknown;
  }
}

Tone decisionTone(Prediction? p) => switch (p?.decision) {
      Decision.noNeed => Tone.green,
      Decision.withinHours => Tone.amber,
      Decision.immediate => Tone.red,
      _ => Tone.gray,
    };

IconData decisionIcon(Prediction? p) => switch (p?.decision) {
      Decision.noNeed => Icons.check_circle_outline_rounded,
      Decision.withinHours => Icons.schedule_rounded,
      Decision.immediate => Icons.water_drop_rounded,
      _ => Icons.hourglass_empty_rounded,
    };

String modeLabel(AppLocalizations t, String mode) => switch (mode) { 'auto' => t.modeAuto, 'manual' => t.modeManual, _ => t.modeOff };

String methodLabel(AppLocalizations t, String m) => switch (m) { 'drip' => t.methodDrip, 'sprinkler' => t.methodSprinkler, _ => t.methodSurface };

String triggerLabel(AppLocalizations t, String trig) => switch (trig) {
      'ai' => t.triggerAi,
      'schedule' => t.triggerSchedule,
      'threshold' => t.triggerThreshold,
      'emergency_stop' => t.triggerEmergency,
      _ => t.triggerManual,
    };

String statusLabel(AppLocalizations t, String s) => switch (s) {
      'queued' => t.statusQueued,
      'running' => t.statusRunning,
      'completed' => t.statusCompleted,
      'aborted' => t.statusAborted,
      _ => t.statusFailed,
    };

Tone statusTone(String s) => switch (s) { 'completed' => Tone.green, 'running' => Tone.blue, 'queued' => Tone.amber, 'aborted' => Tone.gray, _ => Tone.red };

String soilLabel(AppLocalizations t, String code) => switch (code) { 'fine' => t.soilFine, 'medium' => t.soilMedium, _ => t.soilCoarse };

/// Most urgent zone first: immediate, then soonest "within hours", then the rest.
int urgency(Zone z) => switch (z.prediction?.decision) {
      Decision.immediate => 0,
      Decision.withinHours => 1,
      Decision.noNeed => 2,
      _ => 3,
    };
