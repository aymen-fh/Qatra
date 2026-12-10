// Qatra sensor node (ESP32). Reads soil moisture + DHT every 30 s, publishes every `interval` s over MQTT/TLS.
// Secrets are NOT in the source: Wi-Fi + MQTT credentials live in NVS (see docs/hardware/wiring.md, "Provisioning").
#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <DHT.h>
#include <esp_task_wdt.h>
#include <algorithm>
#include <time.h>

extern const char ca_start[] asm("_binary_certs_ca_pem_start");  // pinned private CA (not the system store)

static Preferences prefs;
static WiFiClientSecure tls;
static PubSubClient mqtt(tls);
static DHT dht(PIN_DHT, DHT_TYPE);

struct Cfg { String ssid, wpass, host, devId, mqttPass, farm, zone; uint16_t port = 8883; int dry = 3200, wet = 1400; uint32_t interval = 60; } cfg;

static uint32_t seqNo = 0, lastRead = 0, lastPub = 0, wifiBackoff = 1000, lastWifiTry = 0;
static float lastT = NAN, lastH = NAN;
static int lastRaw = 0;

static String topic(const char* leaf) { return "qatra/" + cfg.farm + "/dev/" + cfg.devId + "/" + leaf; }

static void loadCfg() {
  prefs.begin("qatra", true);
  cfg.ssid = prefs.getString("ssid", ""); cfg.wpass = prefs.getString("wpass", ""); cfg.host = prefs.getString("host", "");
  cfg.port = prefs.getUShort("port", 8883); cfg.devId = prefs.getString("dev", ""); cfg.mqttPass = prefs.getString("mpass", "");
  cfg.farm = prefs.getString("farm", ""); cfg.zone = prefs.getString("zone", ""); cfg.dry = prefs.getInt("dry", 3200);
  cfg.wet = prefs.getInt("wet", 1400); cfg.interval = prefs.getUInt("interval", 60);
  prefs.end();
}

// Serial provisioning:  set <key> <value>   keys: ssid wpass host port dev mpass farm zone dry wet interval  |  read  |  reboot
static void handleSerial() {
  if (!Serial.available()) return;
  String line = Serial.readStringUntil('\n'); line.trim();
  if (line == "reboot") ESP.restart();
  if (line == "read") { Serial.printf("soil_raw=%d temp=%.1f hum=%.1f\n", lastRaw, lastT, lastH); return; }
  if (!line.startsWith("set ")) return;
  int sp = line.indexOf(' ', 4); if (sp < 0) return;
  String k = line.substring(4, sp), v = line.substring(sp + 1);
  prefs.begin("qatra", false);
  if (k == "port") prefs.putUShort("port", v.toInt()); else if (k == "dry" || k == "wet") prefs.putInt(k.c_str(), v.toInt());
  else if (k == "interval") prefs.putUInt("interval", v.toInt()); else prefs.putString(k.c_str(), v);
  prefs.end(); Serial.println("ok (reboot to apply)");
}

static int readSoilMedian() {
  int s[5];
  digitalWrite(PIN_SOIL_PWR, HIGH); delay(100);
  for (int i = 0; i < 5; i++) { s[i] = analogRead(PIN_SOIL_ADC); delay(10); }
  digitalWrite(PIN_SOIL_PWR, LOW);
  std::sort(s, s + 5);
  return s[2];
}

static bool timeValid() { return time(nullptr) > 1700000000; }

static void wifiLoop() {
  if (WiFi.status() == WL_CONNECTED) { wifiBackoff = 1000; return; }
  if (millis() - lastWifiTry < wifiBackoff) return;
  lastWifiTry = millis(); wifiBackoff = std::min<uint32_t>(wifiBackoff * 2, 60000);  // exponential backoff
  WiFi.begin(cfg.ssid.c_str(), cfg.wpass.c_str());
}

static void mqttLoop() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (!mqtt.connected()) {
    static uint32_t lastTry = 0; if (millis() - lastTry < 5000) return; lastTry = millis();
    String lwt = "{\"state\":\"offline\"}";
    if (mqtt.connect(cfg.devId.c_str(), cfg.devId.c_str(), cfg.mqttPass.c_str(), topic("status").c_str(), 1, true, lwt.c_str())) {
      JsonDocument d; d["state"] = "online"; d["uptime_s"] = millis() / 1000; d["heap"] = ESP.getFreeHeap(); d["ip"] = WiFi.localIP().toString();
      String o; serializeJson(d, o); mqtt.publish(topic("status").c_str(), o.c_str(), true);
    }
  }
  mqtt.loop();
}

static void publishTelemetry() {
  if (!mqtt.connected() || !timeValid()) return;  // never publish with a wrong clock: the gateway rejects it anyway
  JsonDocument d;
  d["seq"] = ++seqNo; d["ts"] = (double)time(nullptr); d["zone_id"] = cfg.zone; d["soil_raw"] = lastRaw;
  d["soil_pct"] = constrain((lastRaw - cfg.dry) * 100.0 / (cfg.wet - cfg.dry), 0.0, 100.0);
  if (!isnan(lastT)) d["air_temp_c"] = lastT;
  if (!isnan(lastH)) d["air_hum_pct"] = lastH;
  d["rssi"] = WiFi.RSSI(); d["fw"] = FW_VERSION;
  String o; serializeJson(d, o); mqtt.publish(topic("telemetry").c_str(), o.c_str());
}

void setup() {
  pinMode(PIN_SOIL_PWR, OUTPUT); digitalWrite(PIN_SOIL_PWR, LOW);
  Serial.begin(115200); analogReadResolution(12); dht.begin(); loadCfg();
  if (cfg.ssid.isEmpty() || cfg.host.isEmpty() || cfg.devId.isEmpty()) Serial.println("NOT PROVISIONED: use 'set ssid ...' (see docs/hardware/wiring.md)");
  tls.setCACert(ca_start);                       // verifies the broker certificate against our private CA
  mqtt.setServer(cfg.host.c_str(), cfg.port); mqtt.setBufferSize(512);
  WiFi.mode(WIFI_STA); WiFi.setAutoReconnect(true);
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  esp_task_wdt_init(60, true); esp_task_wdt_add(nullptr);  // reboot if the loop ever hangs
}

void loop() {
  esp_task_wdt_reset(); handleSerial(); wifiLoop(); mqttLoop();
  if (millis() - lastRead >= 30000 || lastRead == 0) {
    lastRead = millis(); lastRaw = readSoilMedian();
    float t = dht.readTemperature(), h = dht.readHumidity();  // DHT measures AIR, not soil
    lastT = t; lastH = h;
  }
  if (millis() - lastPub >= cfg.interval * 1000UL) {
    lastPub = millis(); publishTelemetry();
#if DEEP_SLEEP
    mqtt.loop(); delay(200); esp_deep_sleep(cfg.interval * 1000000ULL);
#endif
  }
}
