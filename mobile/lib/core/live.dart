import 'dart:async';
import 'dart:convert';

import 'package:web_socket_channel/web_socket_channel.dart';

import 'api/api_client.dart';
import 'config.dart';

/// Live WebSocket stream (`/ws?token=`). Reconnects with exponential backoff and a fresh access token; resubscribes to the wanted channels.
/// Events: {channel, type: reading|prediction|irrigation|alert|notification, ...}.
class LiveService {
  LiveService(this._session);
  final AuthSession _session;
  final _events = StreamController<Map<String, dynamic>>.broadcast();
  final _connected = StreamController<bool>.broadcast();
  WebSocketChannel? _ch;
  Set<String> _wanted = {};
  bool _running = false;
  bool isConnected = false;
  int _attempt = 0;
  Timer? _retry, _ping;

  Stream<Map<String, dynamic>> get events => _events.stream;
  Stream<bool> get connection => _connected.stream;

  void start() {
    if (_running) return;
    _running = true;
    _connect();
  }

  void setChannels(Set<String> channels) {
    final added = channels.difference(_wanted);
    final removed = _wanted.difference(channels);
    _wanted = channels;
    if (isConnected) {
      if (added.isNotEmpty) _send({'subscribe': added.toList()});
      if (removed.isNotEmpty) _send({'unsubscribe': removed.toList()});
    }
  }

  void _send(Map<String, dynamic> m) {
    try {
      _ch?.sink.add(jsonEncode(m));
    } catch (_) {}
  }

  Future<void> _connect() async {
    if (!_running) return;
    final token = _session.accessToken;
    if (token == null) {
      _scheduleRetry();
      return;
    }
    try {
      final ch = WebSocketChannel.connect(Uri.parse('${AppConfig.wsUrl}/ws?token=${Uri.encodeQueryComponent(token)}'));
      _ch = ch;
      await ch.ready;
      isConnected = true;
      _attempt = 0;
      _connected.add(true);
      if (_wanted.isNotEmpty) _send({'subscribe': _wanted.toList()});
      _ping?.cancel();
      _ping = Timer.periodic(const Duration(seconds: 30), (_) => _send({'type': 'ping'}));
      ch.stream.listen((raw) {
        try {
          final m = jsonDecode(raw as String);
          if (m is Map<String, dynamic> && m['channel'] != null && m['type'] != 'subscribed' && m['type'] != 'denied') _events.add(m);
        } catch (_) {}
      }, onDone: () => _lost(ch.closeCode), onError: (_) => _lost(null), cancelOnError: true);
    } catch (_) {
      _lost(null);
    }
  }

  Future<void> _lost(int? code) async {
    _ping?.cancel();
    final neverOpened = !isConnected;
    if (isConnected) {
      isConnected = false;
      _connected.add(false);
    }
    if (!_running) return;
    // token expired or revoked: get a new one before reconnecting. A refused handshake (no close code on web) is treated the same after a retry.
    if (code == 4401 || (neverOpened && _attempt >= 1)) await _session.refresh();
    _scheduleRetry();
  }

  void _scheduleRetry() {
    _retry?.cancel();
    final secs = [1, 2, 4, 8, 15, 30][_attempt.clamp(0, 5)];
    _attempt++;
    _retry = Timer(Duration(seconds: secs), _connect);
  }

  void stop() {
    _running = false;
    _retry?.cancel();
    _ping?.cancel();
    _ch?.sink.close();
    _ch = null;
    isConnected = false;
    _wanted = {};
    _connected.add(false);
  }
}
