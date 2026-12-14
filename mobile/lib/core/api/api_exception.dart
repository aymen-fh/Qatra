import 'package:dio/dio.dart';

import '../../l10n/app_localizations.dart';

/// Backend errors arrive as `{"detail": "<code>"}` (or a validation list / `{error: ...}` object for 422).
class ApiException implements Exception {
  ApiException(this.status, this.code, {this.network = false});
  final int status;
  final String code;
  final bool network;

  factory ApiException.from(Object e) {
    if (e is ApiException) return e;
    if (e is DioException) {
      final r = e.response;
      if (r == null) return ApiException(0, 'network', network: true);
      final d = r.data;
      var code = 'http_${r.statusCode}';
      if (d is Map) {
        final detail = d['detail'];
        if (detail is String) {
          code = detail;
        } else if (detail is Map && detail['error'] is String) {
          code = detail['error'] as String;
        } else if (detail is List) {
          code = 'validation';
        }
      }
      return ApiException(r.statusCode ?? 0, code);
    }
    return ApiException(0, 'unknown');
  }

  String message(AppLocalizations t) {
    if (network) return t.errNetwork;
    switch (code) {
      case 'invalid_credentials':
        return t.errInvalidCredentials;
      case 'invalid_token':
      case 'invalid_refresh_token':
      case 'not_authenticated':
        return t.errSessionExpired;
      case 'forbidden':
        return t.errForbidden;
      case 'not_found':
        return t.errNotFound;
      case 'confirmation_required':
        return t.errConfirmation;
      case 'exceeds_max_runtime':
        return t.errMaxRuntime;
      case 'flow_rate_unknown':
        return t.errFlowUnknown;
      case 'already_irrigating':
        return t.errAlreadyIrrigating;
      case 'too_soon':
        return t.errTooSoon;
      case 'too_many_commands':
        return t.errTooMany;
      case 'zone_off':
        return t.errZoneOff;
      case 'not_irrigating':
        return t.errNotIrrigating;
      case 'irrigation_in_progress':
        return t.errInProgress;
      case 'weak_password':
        return t.errWeakPassword;
      case 'invalid_phone':
        return t.invalidPhone;
      case 'phone_exists':
        return t.phoneExists;
      case 'too_many_signups':
        return t.tooManySignups;
      default:
        return t.errGeneric;
    }
  }

  @override
  String toString() => 'ApiException($status, $code)';
}
