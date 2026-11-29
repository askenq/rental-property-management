#include <Arduino.h>

constexpr int relayPin = 23;
constexpr int reedPin = 22;
constexpr uint32_t pulseMs = 1000;
constexpr uint32_t cooldownMs = 10000;
bool pulsing = false;
bool tested = false;
uint32_t startedAt = 0;
uint32_t lastReport = 0;

void setup() {
    digitalWrite(relayPin, HIGH);
    pinMode(relayPin, OUTPUT);
    digitalWrite(relayPin, HIGH);
    pinMode(reedPin, INPUT_PULLUP);
    Serial.begin(115200);
    Serial.println("LOCK TEST | COM=+12V | NO=LOCK+ | active LOW");
    Serial.println("u = relay ON for 1 second | x = relay OFF");
}

void loop() {
    const uint32_t now = millis();
    if (pulsing && now - startedAt >= pulseMs) {
        digitalWrite(relayPin, HIGH);
        pulsing = false;
        Serial.println("PULSE END | GPIO23=HIGH | RELAY OFF");
    }
    while (Serial.available()) {
        const char command = Serial.read();
        if (command == 'x') {
            digitalWrite(relayPin, HIGH);
            pulsing = false;
            Serial.println("STOP | RELAY OFF");
        } else if (command == 'u' && !pulsing && (!tested || now - startedAt >= cooldownMs)) {
            startedAt = now;
            tested = true;
            pulsing = true;
            digitalWrite(relayPin, LOW);
            Serial.println("PULSE START | GPIO23=LOW | RELAY ON | 1000 ms");
        } else if (command == 'u') {
            Serial.println("WAIT | 10 seconds between tests");
        }
    }
    if (now - lastReport >= 1000) {
        lastReport = now;
        Serial.printf("RELAY=%s | GPIO22=%d\n", pulsing ? "ON" : "OFF", digitalRead(reedPin));
    }
    delay(2);
}
