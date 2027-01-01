-- 소음계 / Sound meter -- sample SD app for Lua API level 2 (mic).
--
-- The microphone level (0..1000, -70 to -10 dBFS) as a bar with the loudest
-- of the last few seconds marked, and the loudest since the app opened. The
-- first time it asks, the device asks the user whether to allow the
-- microphone; the answer is kept.

local KO = sys.lang() == "ko"
local function tr(ko, en) return KO and ko or en end

local PERIOD = 500        -- ms between readings (each repaint is a panel refresh)
local HOLD   = 3000       -- ms the peak mark stays
local STEP   = 20         -- the bar moves in steps of 2 %, so silence does not repaint

local S = {
  level = 0, peak = 0, peak_ms = 0, max = 0,
  why = nil,              -- nil, or "asking" / "denied" / "permission" / "unavailable"
  next_ms = 0,
}

local function sample()
  local v, why = mic.level()
  local before = string.format("%d %d %d %s", S.level, S.peak, S.max, S.why)
  local now = sys.ms()
  if v then
    S.why = nil
    S.level = (v + STEP // 2) // STEP * STEP
    if S.level >= S.peak or now - S.peak_ms > HOLD then S.peak, S.peak_ms = S.level, now end
    if S.level > S.max then S.max = S.level end
  else
    S.why = why
  end
  return before ~= string.format("%d %d %d %s", S.level, S.peak, S.max, S.why)
end

function on_show()
  S.next_ms = 0
  sample()
  return true
end

function on_tick()
  local now = sys.ms()
  if now < S.next_ms then return false end
  S.next_ms = now + PERIOD
  return sample()
end

function on_touch(x, y, phase)
  if phase ~= "up" or y < g.h() - (g.w() > g.h() and 160 or 200) then return false end
  S.max, S.peak = S.level, S.level      -- tap the bottom: start over
  return true
end

local function centered(y, s) g.text(g.w() // 2 - g.textw(s) // 2, y, s) end

local MESSAGES = {
  asking      = {"마이크 허용을 기다립니다", "Waiting for the microphone"},
  denied      = {"마이크를 허용하지 않았습니다. 질문을 닫았다면 앱을 다시 열면 다시 묻고, 거부했다면 앱을 지우고 다시 설치하면 다시 묻습니다",
                 "The microphone is not allowed. If you closed the question, open the app again to be asked; if you chose Deny, delete and reinstall the app"},
  permission  = {"app.txt의 uses에 mic이 없습니다", "app.txt does not list mic in uses"},
  unavailable = {"마이크를 켜지 못했습니다", "The microphone did not start"},
}

-- Words wrapped to the width, centred, from y down.
local function paragraph(y, s)
  local line = ""
  for word in s:gmatch("%S+") do
    local try = line == "" and word or (line .. " " .. word)
    if g.textw(try) > g.w() - 48 and line ~= "" then
      centered(y, line); y = y + g.line_h(); line = word
    else
      line = try
    end
  end
  if line ~= "" then centered(y, line) end
end

function on_draw()
  g.clear()
  local w, h = g.w(), g.h()
  local wide = w > h
  if S.why then
    local m = MESSAGES[S.why] or {S.why, S.why}
    paragraph(wide and 180 or 340, tr(m[1], m[2]))
    return
  end

  -- The bar: 0 at the left, 1000 at the right, with the peak mark.
  local x, y, bw, bh = 40, wide and 170 or 300, w - 80, 72
  g.rect(x, y, bw, bh, 3)
  g.rect(x + 3, y + 3, bw - 6, bh - 6, 0)
  local fill = (bw - 12) * S.level // 1000
  if fill > 0 then g.rect(x + 6, y + 6, fill, bh - 12, 3) end
  local px = x + 6 + (bw - 12) * S.peak // 1000
  g.rect(px - 2, y - 16, 4, bh + 32, 3)

  -- dBFS for the curious: the bar's scale is -70 .. -10.
  local db = -70 + S.level * 60 // 1000
  centered(y + bh + (wide and 28 or 40), string.format("%d dBFS", db))
  centered(y - (wide and 74 or 80), tr("지금 소리", "Now"))

  local top = string.format("%s %d dBFS", tr("가장 큰 소리", "Loudest"), -70 + S.max * 60 // 1000)
  centered(h - (wide and 150 or 180), top)
  centered(h - (wide and 96 or 130), tr("여기를 누르면 처음부터", "Tap here to start over"))
end
