// Browser: there is no I2C bus. Nothing above hal/ talks to it directly, so
// every transfer just fails.
#include "hal_i2c.h"

namespace hal::i2c {

esp_err_t init() { return ESP_OK; }
esp_err_t readReg8(uint8_t, uint8_t, uint8_t*, uint32_t) { return ESP_ERR_NOT_SUPPORTED; }
esp_err_t readRegN(uint8_t, uint8_t, uint8_t*, size_t, uint32_t) { return ESP_ERR_NOT_SUPPORTED; }
esp_err_t writeReg8(uint8_t, uint8_t, uint8_t, uint32_t) { return ESP_ERR_NOT_SUPPORTED; }
esp_err_t rmw8(uint8_t, uint8_t, uint8_t, uint8_t, uint32_t) { return ESP_ERR_NOT_SUPPORTED; }
esp_err_t probe(uint8_t) { return ESP_ERR_NOT_SUPPORTED; }
void lock() {}
void unlock() {}

}  // namespace hal::i2c
