#include <Arduino.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <driver/gpio.h>
#ifndef LOCK_USB
#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <time.h>
#endif
#if __has_include("../include/rental_config.h")
#include "../include/rental_config.h"
#else
#include "rental_config.example.h"
#endif

struct DeviceState {
    bool doorClosed;
    bool unlocked;
    bool relayReady;
    char commandId[37];
    char result[12];
};

struct Command {
    char id[37];
    bool unlock;
    uint32_t receivedAt;
    uint32_t ttl;
};

SemaphoreHandle_t stateMutex;
QueueHandle_t commandQueue;
Preferences preferences;
DeviceState state{};
String bootId;
uint32_t unlockStarted = 0;
bool storageReady = false;

constexpr gpio_num_t relayGpio = static_cast<gpio_num_t>(RELAY_PIN);

int relayLevel(bool unlock) {
    const bool energized = unlock == RELAY_ENERGIZED_WHEN_UNLOCKED;
    return energized ? (RELAY_ACTIVE_LOW ? LOW : HIGH) : (RELAY_ACTIVE_LOW ? HIGH : LOW);
}

bool writeRelay(bool unlock) {
    const int level = relayLevel(unlock);
    if (gpio_set_level(relayGpio, level) != ESP_OK) return false;
    delayMicroseconds(30);
    return gpio_get_level(relayGpio) == level;
}

DeviceState snapshot() {
    xSemaphoreTake(stateMutex, portMAX_DELAY);
    DeviceState copy = state;
    xSemaphoreGive(stateMutex);
    return copy;
}

void applyCommand(const Command &command) {
    DeviceState current = snapshot();
    if (String(current.commandId) == command.id) return;
    if (millis() - command.receivedAt >= command.ttl) return;
    if (!storageReady || preferences.putString("command", command.id) == 0) return;
    xSemaphoreTake(stateMutex, portMAX_DELAY);
    strlcpy(state.commandId, command.id, sizeof(state.commandId));
    strlcpy(state.result, "uncertain", sizeof(state.result));
    if (!current.relayReady || (command.unlock && current.unlocked)) {
        strlcpy(state.result, "rejected", sizeof(state.result));
        xSemaphoreGive(stateMutex);
        return;
    }
    if (!writeRelay(command.unlock)) {
        writeRelay(false);
        state.unlocked = false;
        state.relayReady = false;
        strlcpy(state.result, "rejected", sizeof(state.result));
        xSemaphoreGive(stateMutex);
        return;
    }
    state.unlocked = command.unlock;
    unlockStarted = millis();
    strlcpy(state.result, "applied", sizeof(state.result));
    xSemaphoreGive(stateMutex);
}

String makeReport(int rssi) {
    const DeviceState current = snapshot();
    JsonDocument report;
    report["doorClosed"] = current.doorClosed;
    report["unlocked"] = current.unlocked;
    report["hardwareReady"] = current.relayReady;
    report["rssi"] = rssi;
    report["bootId"] = bootId;
    if (current.commandId[0]) report["lastCommandId"] = current.commandId;
    else report["lastCommandId"] = nullptr;
    report["lastCommandResult"] = current.result;
    String body;
    serializeJson(report, body);
    return body;
}

void queueReply(const JsonDocument &reply, uint32_t elapsed) {
    const JsonObjectConst object = reply["command"].as<JsonObjectConst>();
    const String id = object["id"] | "";
    const String action = object["action"] | "";
    const uint32_t ttl = object["ttlMs"] | 0;
    if (id.length() != 36 || (action != "LOCK" && action != "UNLOCK") || ttl <= elapsed || ttl > 15000) return;
    Command command{};
    strlcpy(command.id, id.c_str(), sizeof(command.id));
    command.unlock = action == "UNLOCK";
    command.receivedAt = millis();
    command.ttl = ttl - elapsed;
    if (command.unlock) xQueueSend(commandQueue, &command, 0);
    else xQueueOverwrite(commandQueue, &command);
}

#ifdef LOCK_USB
void networkTask(void *) {
    String line;
    bool overflow = false;
    constexpr uint32_t usbSyncIntervalMs = 250;
    uint32_t lastReport = millis() - usbSyncIntervalMs;
    for (;;) {
        const uint32_t now = millis();
        if (now - lastReport >= usbSyncIntervalMs) {
            lastReport = now;
            Serial.println(makeReport(-1));
        }
        while (Serial.available()) {
            const char value = Serial.read();
            if (value == '\n') {
                JsonDocument reply;
                if (!overflow && !deserializeJson(reply, line) && reply["bootId"].as<String>() == bootId) {
                    queueReply(reply, millis() - lastReport);
                }
                line = "";
                overflow = false;
            } else if (line.length() < 1024) {
                line += value;
            } else {
                overflow = true;
            }
        }
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}
#else
void syncDevice() {
    const String base = SERVER_URL;
    const bool tls = base.startsWith("https://");
    if (!tls && (!ALLOW_INSECURE_HTTP || !base.startsWith("http://"))) return;
    if (tls && time(nullptr) < 1700000000) return;
    WiFiClient plain;
    WiFiClientSecure secure;
    HTTPClient http;
    secure.setCACert(ROOT_CA);
    secure.setHandshakeTimeout(5);
    const String endpoint = base + "/api/locks/device/sync";
    const bool started = tls ? http.begin(secure, endpoint) : http.begin(plain, endpoint);
    if (!started) return;
    http.setConnectTimeout(3000);
    http.setTimeout(4000);
    http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Device-Id", DEVICE_ID);
    http.addHeader("X-Device-Token", DEVICE_TOKEN);
    const uint32_t requestStarted = millis();
    const int status = http.POST(makeReport(WiFi.RSSI()));
    if (status == 200 && http.getSize() <= 2048) {
        JsonDocument reply;
        if (!deserializeJson(reply, http.getString())) queueReply(reply, millis() - requestStarted);
    }
    if (status != 200) Serial.printf("Sync HTTP: %d\n", status);
    http.end();
}

void networkTask(void *) {
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    configTime(0, 0, "pool.ntp.org", "time.google.com");
    uint32_t retryAt = millis();
    for (;;) {
        if (WiFi.status() == WL_CONNECTED) syncDevice();
        else if (millis() - retryAt >= 10000) {
            retryAt = millis();
            WiFi.reconnect();
        }
        vTaskDelay(pdMS_TO_TICKS(SYNC_INTERVAL_MS));
    }
}

#endif

void setup() {
    static_assert(RELAY_PIN != REED_PIN, "Relay and reed pins must differ");
    static_assert(MAX_UNLOCK_MS > 0 && MAX_UNLOCK_MS <= 5000, "Unlock duration must be at most 5000 ms");
    if (HARDWARE_VERIFIED) {
        gpio_set_level(relayGpio, relayLevel(false));
        if (gpio_set_direction(relayGpio, GPIO_MODE_INPUT_OUTPUT) == ESP_OK) {
            state.relayReady = writeRelay(false);
        }
    } else pinMode(RELAY_PIN, INPUT);
    pinMode(REED_PIN, INPUT_PULLUP);
    Serial.begin(115200);
    stateMutex = xSemaphoreCreateMutex();
    commandQueue = xQueueCreate(1, sizeof(Command));
    if (!stateMutex || !commandQueue) {
        Serial.println("Initialization failed");
        while (true) delay(1000);
    }
    storageReady = preferences.begin("rental-lock", false);
    String previous = storageReady ? preferences.getString("command", "") : "";
    strlcpy(state.commandId, previous.c_str(), sizeof(state.commandId));
    strlcpy(state.result, previous.isEmpty() ? "none" : "uncertain", sizeof(state.result));
    state.doorClosed = digitalRead(REED_PIN) == (REED_CLOSED_LOW ? LOW : HIGH);
    char boot[17];
    snprintf(boot, sizeof(boot), "%08lx%08lx", static_cast<unsigned long>(esp_random()), static_cast<unsigned long>(esp_random()));
    bootId = boot;
    if (xTaskCreate(networkTask, "lock-network", 12288, nullptr, 1, nullptr) != pdPASS) Serial.println("Network task failed");
    Serial.println("Rental Lock ready");
}

void loop() {
    static bool candidate = digitalRead(REED_PIN) == (REED_CLOSED_LOW ? LOW : HIGH);
    static uint32_t changedAt = millis();
    const bool reading = digitalRead(REED_PIN) == (REED_CLOSED_LOW ? LOW : HIGH);
    if (reading != candidate) {
        candidate = reading;
        changedAt = millis();
    }
    xSemaphoreTake(stateMutex, portMAX_DELAY);
    if (millis() - changedAt >= REED_DEBOUNCE_MS) state.doorClosed = candidate;
    if (state.unlocked && millis() - unlockStarted >= MAX_UNLOCK_MS) {
        if (!writeRelay(false)) state.relayReady = false;
        state.unlocked = false;
    }
    xSemaphoreGive(stateMutex);
    Command command{};
    if (xQueueReceive(commandQueue, &command, 0) == pdTRUE) applyCommand(command);
    delay(5);
}
