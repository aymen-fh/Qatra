// Qatra pump controller (ESP32). Only switches the pump relay. It obeys the gateway but protects itself:
// pump OFF at boot, and OFF when (a) max_runtime elapsed, (b) no gateway heartbeat for HEARTBEAT_TIMEOUT_MS, (c) MQTT disconnected.
#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <esp_task_wdt.h>
#include <time.h>

extern const char ca_start[] asm("_binary_certs_ca_pem_start");

static Preferences prefs;
static WiFiClientSecure tls;
static PubSubClient mqtt(tls);
struct Cfg { String ssid, wpass, host, devId, mqttPass, farm; uint16_t port = 8883; } cfg;

static bool pumpOn = false, manual = false;
static uint32_t deadlineMs = 0, lastHeartbeat = 0, wifiBackoff = 1000, lastWifiTry = 0;
static String nonces[16]; static uint8_t nonceIdx = 0;
static uint32_t tankSeq = 0, lastTankMs = 0;

// Water level sensor (analog module) in the tank. Powered only while measuring: the exposed traces corrode under constant DC.
static int readTankRaw() {
  digitalWrite(PIN_TANK_PWR, HIGH); delay(20);
  uint32_t sum = 0; for (int i = 0; i < 16; i++) { sum += analogRead(PIN_TANK_ADC); delay(2); }
  digitalWrite(PIN_TANK_PWR, LOW);
  return (int)(sum / 16);
}
static void publishTank() {
  if (!mqtt.connected() || time(nullptr) <= 1700000000) return;
  JsonDocument d; d["seq"] = ++tankSeq; d["ts"] = (double)time(nullptr); d["tank_raw"] = readTankRaw(); d["rssi"] = WiFi.RSSI(); d["fw"] = FW_VERSION;
  String o; serializeJson(d, o); mqtt.publish(topic("dev", "telemetry").c_str(), o.c_str());  // the gateway converts raw -> % with the empty/full calibration
}

static inline void relayWrite(bool on) { digitalWrite(PIN_RELAY, (on ^ RELAY_ACTIVE_LOW) ? HIGH : LOW); }
static String topic(const char* grp, const char* leaf) { return "qatra/" + cfg.farm + "/" + grp + "/" + cfg.devId + "/" + leaf; }
static bool timeValid() { return time(nullptr) > 1700000000; }

static void ack(const String& cmdId, const char* result) {
  if (!mqtt.connected()) return;
  JsonDocument d; d["cmd_id"] = cmdId; d["result"] = result; d["state"] = pumpOn ? "on" : "off"; d["ts"] = (double)time(nullptr);
  String o; serializeJson(d, o); mqtt.publish(topic("pump", "ack").c_str(), o.c_str());
}

static void setPump(bool on, uint32_t runtimeS = 0) {
  pumpOn = on; relayWrite(on); digitalWrite(PIN_LED, on);
  deadlineMs = on ? millis() + min<uint32_t>(runtimeS, HARD_MAX_RUNTIME_S) * 1000UL : 0;
}

static void failsafe(const char* why) {
  if (!pumpOn) return;
  setPump(false); manual = false;
  ack(String("failsafe-") + why, "failsafe");
}

static bool seenNonce(const String& n) { for (auto& x : nonces) if (x == n) return true; return false; }

static void onMessage(char* t, byte* payload, unsigned int len) {
  String tp(t);
  if (tp.endsWith("/gw/heartbeat")) { lastHeartbeat = millis(); return; }
  JsonDocument d; if (deserializeJson(d, payload, len)) return;
  String cmdId = d["cmd_id"] | "", action = d["action"] | "", nonce = d["nonce"] | "";
  double ts = d["ts"] | 0.0;
  // replay / freshness protection: needs NTP time, old ts (>60 s skew) or repeated nonce are rejected
  if (!timeValid() || fabs((double)time(nullptr) - ts) > 60 || nonce.isEmpty() || seenNonce(nonce) || (action != "on" && action != "off")) { ack(cmdId, "rejected"); return; }
  nonces[nonceIdx++ % 16] = nonce;
  if (action == "on") {
    uint32_t run = d["max_runtime_s"] | 0;
    if (run == 0) { ack(cmdId, "rejected"); return; }
    manual = false; lastHeartbeat = millis(); setPump(true, run);
  } else { setPump(false); manual = false; }
  ack(cmdId, "ok");
}

static void loadCfg() {
  prefs.begin("qatra", true);
  cfg.ssid = prefs.getString("ssid", ""); cfg.wpass = prefs.getString("wpass", ""); cfg.host = prefs.getString("host", "");
  cfg.port = prefs.getUShort("port", 8883); cfg.devId = prefs.getString("dev", ""); cfg.mqttPass = prefs.getString("mpass", ""); cfg.farm = prefs.getString("farm", "");
  prefs.end();
}

static void handleSerial() {
  if (!Serial.available()) return;
  String line = Serial.readStringUntil('\n'); line.trim();
  if (line == "reboot") ESP.restart();
  if (!line.startsWith("set ")) return;
  int sp = line.indexOf(' ', 4); if (sp < 0) return;
  String k = line.substring(4, sp), v = line.substring(sp + 1);
  prefs.begin("qatra", false);
  if (k == "port") prefs.putUShort("port", v.toInt()); else prefs.putString(k.c_str(), v);
  prefs.end(); Serial.println("ok (reboot to apply)");
}

static void connectLoop() {
  if (WiFi.status() != WL_CONNECTED) {
    if (millis() - lastWifiTry >= wifiBackoff) { lastWifiTry = millis(); wifiBackoff = min<uint32_t>(wifiBackoff * 2, 60000); WiFi.begin(cfg.ssid.c_str(), cfg.wpass.c_str()); }
    return;
  }
  wifiBackoff = 1000;
  if (!mqtt.connected()) {
    static uint32_t lastTry = 0; if (millis() - lastTry < 5000) return; lastTry = millis();
    String lwt = "{\"state\":\"offline\"}";
    if (mqtt.connect(cfg.devId.c_str(), cfg.devId.c_str(), cfg.mqttPass.c_str(), topic("dev", "status").c_str(), 1, true, lwt.c_str())) {
      mqtt.subscribe(topic("pump", "cmd").c_str(), 1);
      mqtt.subscribe(("qatra/" + cfg.farm + "/gw/heartbeat").c_str());
      lastHeartbeat = millis();
      JsonDocument d; d["state"] = "online"; d["uptime_s"] = millis() / 1000; d["heap"] = ESP.getFreeHeap(); d["ip"] = WiFi.localIP().toString();
      String o; serializeJson(d, o); mqtt.publish(topic("dev", "status").c_str(), o.c_str(), true);
    }
  }
  mqtt.loop();
}

void setup() {
  pinMode(PIN_RELAY, OUTPUT); relayWrite(false);   // FIRST thing at boot/reset: pump OFF
  pinMode(PIN_LED, OUTPUT); pinMode(PIN_BUTTON, INPUT_PULLUP);
  pinMode(PIN_TANK_PWR, OUTPUT); digitalWrite(PIN_TANK_PWR, LOW);
  Serial.begin(115200); loadCfg();
  tls.setCACert(ca_start); mqtt.setServer(cfg.host.c_str(), cfg.port); mqtt.setCallback(onMessage); mqtt.setBufferSize(512);
  WiFi.mode(WIFI_STA); WiFi.setAutoReconnect(true);
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  esp_task_wdt_init(30, true); esp_task_wdt_add(nullptr);
}

void loop() {
  esp_task_wdt_reset(); handleSerial(); connectLoop();
  // ---- failsafes (all independent of the gateway) ----
  if (pumpOn) {
    if ((int32_t)(millis() - deadlineMs) >= 0) failsafe("max_runtime");
    else if (!manual && millis() - lastHeartbeat > HEARTBEAT_TIMEOUT_MS) failsafe("heartbeat_lost");
    else if (!manual && !mqtt.connected()) failsafe("mqtt_disconnected");
  }
  // ---- physical override: short press toggles the pump for MANUAL_RUNTIME_S (maintenance/priming only) ----
  static bool lastBtn = HIGH; static uint32_t lastDeb = 0;
  bool b = digitalRead(PIN_BUTTON);
  if (b != lastBtn && millis() - lastDeb > 50) {
    lastDeb = millis(); lastBtn = b;
    if (b == LOW) { if (pumpOn) { setPump(false); manual = false; } else { manual = true; setPump(true, MANUAL_RUNTIME_S); } }
  }
  if (millis() - lastTankMs > TANK_INTERVAL_MS) { lastTankMs = millis(); publishTank(); }
  if (!pumpOn && !mqtt.connected()) digitalWrite(PIN_LED, (millis() / 500) % 2);  // slow blink = offline
}
