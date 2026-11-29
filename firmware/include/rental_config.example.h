#pragma once

constexpr char WIFI_SSID[] = "YOUR_WIFI_2_4_GHZ";
constexpr char WIFI_PASSWORD[] = "YOUR_WIFI_PASSWORD";
constexpr char SERVER_URL[] = "https://rental.example.com";
constexpr char DEVICE_ID[] = "PASTE_DEVICE_ID";
constexpr char DEVICE_TOKEN[] = "PASTE_DEVICE_TOKEN";
constexpr char ROOT_CA[] = R"PEM(
PASTE_SERVER_ROOT_CA_CERTIFICATE_HERE
)PEM";
constexpr bool ALLOW_INSECURE_HTTP = false;
constexpr int RELAY_PIN = 23;
constexpr int REED_PIN = 22;
constexpr bool HARDWARE_VERIFIED = false;
constexpr bool RELAY_ACTIVE_LOW = true;
constexpr bool RELAY_ENERGIZED_WHEN_UNLOCKED = true;
constexpr bool REED_CLOSED_LOW = true;
constexpr uint32_t MAX_UNLOCK_MS = 3000;
constexpr uint32_t SYNC_INTERVAL_MS = 1000;
constexpr uint32_t REED_DEBOUNCE_MS = 50;
