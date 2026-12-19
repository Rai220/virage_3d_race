// Two independent, positive RC servo pulses -> USB. No actuator outputs.
// ESP32 DevKitC: 25/26 -> USB-UART, iBUS frames. S3 DevKitC: 4/5 -> native USB HID.
#include <Arduino.h>

#if CONFIG_IDF_TARGET_ESP32S3
#if ARDUINO_USB_MODE
#error "Choose USB-OTG (TinyUSB) in the Arduino USB Mode menu"
#endif
#include "USB.h"
#include "USBHIDGamepad.h"
USBHIDGamepad joystick;
constexpr uint8_t STEERING = 4, THROTTLE = 5;
#elif CONFIG_IDF_TARGET_ESP32
constexpr uint8_t STEERING = 25, THROTTLE = 26;
#else
#error "Supported boards: ESP32 DevKitC and ESP32-S3 DevKitC-1"
#endif

#include "pulses.h"
portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
static Pulse steering, throttle;
static void IRAM_ATTR steerEdge() {
  const uint32_t now = micros();
  const bool high = digitalRead(STEERING);
  portENTER_CRITICAL_ISR(&mux);
  steering.edge(now, high);
  portEXIT_CRITICAL_ISR(&mux);
}
static void IRAM_ATTR gasEdge() {
  const uint32_t now = micros();
  const bool high = digitalRead(THROTTLE);
  portENTER_CRITICAL_ISR(&mux);
  throttle.edge(now, high);
  portEXIT_CRITICAL_ISR(&mux);
}
void setup() {
  pinMode(STEERING, INPUT_PULLDOWN);
  pinMode(THROTTLE, INPUT_PULLDOWN);
  attachInterrupt(digitalPinToInterrupt(STEERING), steerEdge, CHANGE);
  attachInterrupt(digitalPinToInterrupt(THROTTLE), gasEdge, CHANGE);
#if CONFIG_IDF_TARGET_ESP32S3
  pinMode(0, INPUT_PULLUP);
  USB.productName("Virage RC PWM");
  joystick.begin();
  USB.begin();
#else
  Serial.begin(115200);
#endif
}
void loop() {
  portENTER_CRITICAL(&mux);
  const uint32_t now = micros();
  const uint16_t x = steering.read(now), y = throttle.read(now);
  portEXIT_CRITICAL(&mux);
#if CONFIG_IDF_TARGET_ESP32S3
  // BOOT works as a gamepad button to enable detection in a browser.
  const bool good = x && y;
  joystick.send(good ? axis(x) : 0, good ? axis(y) : 0, 0,0,0,0,HAT_CENTER, (good ? 0u : (1UL << 31)) | (digitalRead(0)==LOW));
#else
  uint8_t packet[32];
  writeIBus(packet, x, y);
  Serial.write(packet, sizeof packet);
#endif
  delay(8);
}
