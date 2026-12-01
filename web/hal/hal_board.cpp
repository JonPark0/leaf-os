// Browser: no IO expander or panel power rail to drive.
#include "hal_board.h"

namespace hal::board {

esp_err_t init() { return ESP_OK; }
void epdPower(bool) {}
void epdResetPulse() {}

}  // namespace hal::board
