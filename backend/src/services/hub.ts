/** In-process pub/sub for WebSocket fan-out (channels `line:<id>`, `farm:<id>`, `security`). One process only; swap the transport for Redis to scale out. */
export type Msg = Record<string, unknown>;
export type Sink = (msg: Msg) => void;

export class Hub {
  private subs = new Map<string, Set<Sink>>();
  subscribe(channel: string, sink: Sink): void { (this.subs.get(channel) ?? this.subs.set(channel, new Set()).get(channel)!).add(sink); }
  unsubscribe(channel: string, sink: Sink): void {
    const s = this.subs.get(channel);
    if (s) { s.delete(sink); if (!s.size) this.subs.delete(channel); }
  }
  publish(channel: string, message: Msg): void {
    for (const sink of [...(this.subs.get(channel) ?? [])]) { try { sink({ channel, ...message }); } catch { /* a dead socket must not stop the others */ } }
  }
  count(channel: string): number { return this.subs.get(channel)?.size ?? 0; }
}
