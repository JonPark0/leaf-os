-- 수평계 / Level -- sample SD app for Lua API level 2 (imu, led, buzzer).
--
-- Flat on a surface: a bubble in a ring and the tilt along each edge. Held
-- upright, either way up or on its side: how far the screen is turned from
-- straight, for hanging a frame. Within 1 degree the status LED turns green
-- and the buzzer beeps once; it stays level until past 1.5 degrees, so a
-- reading on the edge does not flicker.

local KO = sys.lang() == "ko"
local function tr(ko, en) return KO and ko or en end

local G        = 9.80665
local LEVEL    = 1.0      -- degrees that count as level
local UNLEVEL  = 1.5      -- degrees that end it (hysteresis)
local PERIOD   = 300      -- ms between readings (each repaint is a panel refresh)
local RING     = 150      -- bubble ring radius, px
local BUBBLE   = 22

local S = {
  ok = false, err = nil,
  mode = "flat",          -- "flat" | "upright" | "facedown"
  x = 0, y = 0,           -- tilt along x / y in degrees (flat)
  turn = 0,               -- rotation in the screen plane in degrees (upright)
  level = false,
  next_ms = 0,
}

local function deg(v) return math.deg(math.asin(math.max(-1, math.min(1, v)))) end
local function round1(v) return math.floor(v * 2 + 0.5) / 2 end   -- 0.5 degree steps

-- One reading; true when what is shown changed.
local function sample()
  local ax, ay, az = imu.read()
  if not ax then
    local changed = S.ok or S.err ~= ay
    S.ok, S.err = false, ay        -- the reason: "permission" / "unavailable"
    return changed
  end
  local before = string.format("%s %.1f %.1f %.1f %s %s", S.mode, S.x, S.y, S.turn, S.level, S.ok)
  S.ok, S.err = true, nil
  local limit = S.level and UNLEVEL or LEVEL
  if az <= -0.7 * G then
    -- Face down: the screen cannot be read; say so.
    S.mode = "facedown"
    S.level = false
  elseif az >= 0.7 * G then
    -- Flat: the reaction to gravity points out of the face (z), and its x / y
    -- parts are how far each edge is raised.
    S.mode = "flat"
    S.x = round1(deg(-ax / G))   -- > 0: right edge down
    S.y = round1(deg(-ay / G))   -- > 0: bottom edge down
    S.level = math.abs(S.x) <= limit and math.abs(S.y) <= limit
  else
    -- Upright: the reaction points up the screen (-y) when it is straight.
    -- Measured from the nearest quarter turn, so upside down or on its side
    -- reads too.
    S.mode = "upright"
    local a = math.deg(math.atan(-ax, -ay))
    a = a - 90 * math.floor((a + 45) / 90)
    S.turn = round1(a)
    S.level = math.abs(S.turn) <= limit
  end
  local after = string.format("%s %.1f %.1f %.1f %s %s", S.mode, S.x, S.y, S.turn, S.level, S.ok)
  return before ~= after
end

local was_level = false
local function signal()
  if S.level and not was_level then
    led.set(0, 255, 0)
    buzzer.tone(2000, 80)
  elseif not S.level and was_level then
    led.off()
  end
  was_level = S.level
end

function on_show()
  was_level = false
  S.next_ms = 0
  sample()
  signal()
  return true
end

function on_hide()
  -- The host turns the LED off when the app leaves; start fresh on return.
  was_level = false
end

function on_tick()
  local now = sys.ms()
  if now < S.next_ms then return false end
  S.next_ms = now + PERIOD
  local changed = sample()
  signal()
  return changed
end

local function centered(y, s) g.text(g.w() // 2 - g.textw(s) // 2, y, s) end

local function fmt(v)
  if v == 0 then return "0.0" end
  return string.format("%+.1f", v)
end

local function disc(cx, cy, r, ink)
  for dy = -r, r do
    local dx = math.floor(math.sqrt(r * r - dy * dy) + 0.5)
    g.rect(cx - dx, cy + dy, 2 * dx + 1, 1, ink)
  end
end

local function ring(cx, cy, r, th)
  for dy = -r, r do
    local outer = math.floor(math.sqrt(r * r - dy * dy) + 0.5)
    local ri = r - th
    if math.abs(dy) >= ri then
      g.rect(cx - outer, cy + dy, 2 * outer + 1, 1, 3)
    else
      local inner = math.floor(math.sqrt(ri * ri - dy * dy) + 0.5)
      g.rect(cx - outer, cy + dy, outer - inner, 1, 3)
      g.rect(cx + inner + 1, cy + dy, outer - inner, 1, 3)
    end
  end
end

function on_draw()
  g.clear()
  local w, h = g.w(), g.h()
  local wide = w > h
  local cx, cy = w // 2, wide and 230 or 380
  if not S.ok then
    local msg = S.err == "permission" and tr("app.txt의 uses에 imu가 없습니다", "app.txt does not list imu in uses")
             or tr("기울기 센서를 찾지 못했습니다", "No motion sensor found")
    centered(cy, msg)
    return
  end

  local state = S.level and tr("수평입니다", "Level") or tr("수평이 아닙니다", "Not level")
  if S.mode == "facedown" then
    centered(cy, tr("화면이 아래를 향합니다", "The screen is facing down"))
    return
  elseif S.mode == "flat" then
    if wide then cx, cy = 230, 260 end               -- the numbers go on the right
    ring(cx, cy, RING, 3)
    g.rect(cx - RING + 8, cy, 2 * RING - 16, 1, 3)    -- cross hairs
    g.rect(cx, cy - RING + 8, 1, 2 * RING - 16, 3)
    ring(cx, cy, 2 * BUBBLE, 2)                      -- the level circle
    -- The bubble floats to the high side: opposite the lowered edge.
    -- 10 degrees reaches the ring; further stays on it.
    local reach = RING - BUBBLE - 6
    local bx, by = -S.x / 10 * reach, -S.y / 10 * reach
    local d = math.sqrt(bx * bx + by * by)
    if d > reach then bx, by = bx * reach / d, by * reach / d end
    disc(cx + math.floor(bx + 0.5), cy + math.floor(by + 0.5), BUBBLE, 3)
    if wide then
      local rx, step = 590, g.line_h() + 16
      local function line(i, s) g.text(rx - g.textw(s) // 2, cy - 2 * step + i * step, s) end
      line(0, string.format("%s %s\xC2\xB0", tr("좌우", "X"), fmt(S.x)))
      line(1, string.format("%s %s\xC2\xB0", tr("앞뒤", "Y"), fmt(S.y)))
      line(3, state)
      return
    end
    local y = cy + RING + 40
    centered(y, string.format("%s %s\xC2\xB0    %s %s\xC2\xB0",
      tr("좌우", "X"), fmt(S.x), tr("앞뒤", "Y"), fmt(S.y)))
  else
    local s = fmt(S.turn) .. "\xC2\xB0"
    g.text(cx - g.textw(s) // 2, cy - 20, s)
    centered(cy + 40, tr("세워서 잰 기울기", "Turn while upright"))
  end

  centered(h - 140, state)
end
