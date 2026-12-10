import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:qatra/core/storage/token_store.dart';

typedef Handler = ResponseBody Function(RequestOptions o);

ResponseBody jsonResponse(Object? body, [int status = 200]) =>
    ResponseBody.fromString(jsonEncode(body), status, headers: {Headers.contentTypeHeader: ['application/json']});

/// Routes requests to handlers by "METHOD path"; records every call so tests can assert on what the app sent.
class FakeAdapter implements HttpClientAdapter {
  FakeAdapter(this.routes);
  final Map<String, Handler> routes;
  final List<RequestOptions> calls = [];

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    calls.add(options);
    final h = routes['${options.method} ${options.path}'];
    if (h == null) return jsonResponse({'detail': 'not_found'}, 404);
    return h(options);
  }

  @override
  void close({bool force = false}) {}
}

class MemoryTokenStore extends TokenStore {
  String? token;
  @override
  Future<String?> readRefresh() async => token;
  @override
  Future<void> writeRefresh(String v) async => token = v;
  @override
  Future<void> clear() async => token = null;
}
