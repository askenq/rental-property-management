#include <Arduino.h>

void setup() {
    Serial.begin(115200);
    pinMode(22, INPUT_PULLUP);
    pinMode(23, INPUT);
}

void loop() {
    const int value = digitalRead(22);
    Serial.printf("GPIO22=%d | %s\n", value, value == LOW ? "CONTACT CLOSED" : "CONTACT OPEN");
    delay(250);
}
