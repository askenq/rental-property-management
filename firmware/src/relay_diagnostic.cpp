#include <Arduino.h>

constexpr int relayPin = 23;
bool testing = false;
uint32_t testStarted = 0;

void setup() {
    pinMode(relayPin, INPUT);
    pinMode(22, INPUT_PULLUP);
    Serial.begin(115200);
    Serial.println("RELAY TEST GPIO23 | 0=LOW for 6s | 1=HIGH for 6s | l=hold LOW | h=hold HIGH | x=release pin");
}

void loop() {
    while (Serial.available()) {
        const char command = Serial.read();
        if (command == '0' || command == '1') {
            digitalWrite(relayPin, command == '0' ? LOW : HIGH);
            pinMode(relayPin, OUTPUT);
            digitalWrite(relayPin, command == '0' ? LOW : HIGH);
            testing = true;
            testStarted = millis();
            Serial.printf("TEST %s START | GPIO23=%c | 6 seconds\n", command == '0' ? "LOW" : "HIGH", command);
        } else if (command == 'l' || command == 'h') {
            const int level = command == 'l' ? LOW : HIGH;
            digitalWrite(relayPin, level);
            pinMode(relayPin, OUTPUT);
            digitalWrite(relayPin, level);
            testing = false;
            Serial.printf("GPIO23 HELD %s\n", level == LOW ? "LOW" : "HIGH");
        } else if (command == 'x') {
            pinMode(relayPin, INPUT);
            testing = false;
            Serial.println("GPIO23 INPUT | relay state depends on module");
        }
    }
    if (testing && millis() - testStarted >= 6000) {
        pinMode(relayPin, INPUT);
        testing = false;
        Serial.println("TEST END | GPIO23 INPUT | relay state depends on module");
    }
    delay(5);
}
