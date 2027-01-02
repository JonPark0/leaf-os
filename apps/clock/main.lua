-- 시계 / Clock -- a desk clock with an alarm for the LEAF OS Lua kit.
--
-- Big HH:MM with the date and weekday below. Tap the face for the full screen
-- (no status bar, no buttons) and tap again to come back. 설정 / Settings has the
-- 12 or 24 h display, the face of the digits and the alarm. The firmware keeps
-- and rings the alarm (alarm.set), also when another app is open; the rest is
-- in .state.txt as  format = 24 | 12  and  face = seg | sans | serif.
-- Until the clock has been set (설정 -> 시간 설정, or a Wi-Fi time sync) it
-- shows "--:--" and a hint instead of a wrong time.

local KO = sys.lang() == "ko"
local function tr(ko, en) return KO and ko or en end

local WEEKDAY = KO and {"일", "월", "화", "수", "목", "금", "토"}
                    or {"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}
local MONTH = {"Jan", "Feb", "Mar", "Apr", "May", "Jun",
               "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"}

-- The time settings page only accepts 2020..2099. An earlier year means the
-- RTC was never set and the C clock is counting up from 1970-01-01 at boot.
local MIN_YEAR = 2020

-- ---- layout --------------------------------------------------------------
local DW, DH, TH = 86, 176, 20      -- 7-segment digit width, height, stroke
local GAP = 16                      -- space between its glyphs
local CPAD = 6                      -- extra air on each side of its colon
local MARK_GAP = 20                 -- AM/PM line sits this far above the digits
local DATE_GAP = 40                 -- date line sits this far below them
local MARGIN = 16
local BAND = 40                     -- bottom strip shared with the swipe-up
local SLOP = 24                     -- a tap may wander this far (px)

-- The other faces are icons (icon.m5i: Inter Light and Bodoni Moda, made by
-- tools/icongen/glyphs.py --face), one size for each way the screen is turned.
local FACES = {"seg", "sans", "serif"}
local SIZES = {
  sans  = {tall = {"sp", 94, 33, 118}, wide = {"sl", 166, 58, 205}},   -- prefix, digit, colon, height
  serif = {tall = {"bp", 89, 28, 118}, wide = {"bl", 156, 50, 205}},
}

-- ---- view state ----------------------------------------------------------
local S = {
  h12 = false,        -- 12 h display
  face = "seg",
  full = false,       -- full screen
  page = "clock",     -- or "settings"
  on = false, h = 7, mi = 0, days = 0,   -- the alarm; days: bit 0 Sunday .., 0 once
  minute = nil,       -- sys.now() // 60 at the last on_tick check
  set_shown = false,  -- the last on_draw showed a real time (not "--:--")
  buttons = {},       -- {x, y, w, h, action}, as last drawn
  down = nil,         -- {x, y, button or nil} of a tap in progress
}

-- ---- date helpers ----------------------------------------------------------
-- sys.clock() as a table, or nil while the clock is not set.
local function read_clock()
  local c = sys.clock()
  if type(c) ~= "table" or (tonumber(c.y) or 0) < MIN_YEAR then return nil end
  return c
end

-- Sakamoto's algorithm: 0 = Sunday .. 6 = Saturday (Gregorian).
local SAKAMOTO = {0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4}
local function weekday(y, m, d)
  if m < 3 then y = y - 1 end
  return (y + y // 4 - y // 100 + y // 400 + SAKAMOTO[m] + d) % 7
end

local function date_text(c)
  local wd = WEEKDAY[weekday(c.y, c.mo, c.d) + 1]
  if KO then return string.format("%d월 %d일 (%s)", c.mo, c.d, wd) end
  return string.format("%s, %d %s", wd, c.d, MONTH[c.mo])
end

-- "HH:MM" (24 h) or "H:MM" plus an AM/PM word (12 h); "--:--" when unset.
local function time_text(c)
  if not c then return "--:--", nil end
  if not S.h12 then return string.format("%02d:%02d", c.h, c.mi), nil end
  local h = c.h % 12
  if h == 0 then h = 12 end
  local mark = c.h < 12 and tr("오전", "AM") or tr("오후", "PM")
  return string.format("%d:%02d", h, c.mi), mark
end

-- ---- big 7-segment time ------------------------------------------------
local SEG = {
  ["0"] = "abcdef", ["1"] = "bc",    ["2"] = "abged", ["3"] = "abgcd",
  ["4"] = "fgbc",   ["5"] = "afgcd", ["6"] = "afgedc", ["7"] = "abc",
  ["8"] = "abcdefg",["9"] = "abcfgd", ["-"] = "g",
}

local function draw_digit(x, y, ch)
  local segs = SEG[ch]
  if not segs then return end
  local half = (DH - 3 * TH) // 2
  local function on(s) return segs:find(s, 1, true) ~= nil end
  if on("a") then g.rect(x + TH,      y,                 DW - 2 * TH, TH, 3) end
  if on("f") then g.rect(x,           y + TH,            TH,          half, 3) end
  if on("b") then g.rect(x + DW - TH, y + TH,            TH,          half, 3) end
  if on("g") then g.rect(x + TH,      y + TH + half,     DW - 2 * TH, TH, 3) end
  if on("e") then g.rect(x,           y + 2 * TH + half, TH,          half, 3) end
  if on("c") then g.rect(x + DW - TH, y + 2 * TH + half, TH,          half, 3) end
  if on("d") then g.rect(x + TH,      y + DH - TH,       DW - 2 * TH, TH, 3) end
end

local function glyph_w(ch) return ch == ":" and TH + 2 * CPAD or DW end

local function time_width(s)
  local w = GAP * (#s - 1)
  for i = 1, #s do w = w + glyph_w(s:sub(i, i)) end
  return w
end

-- Draws s with its ink centred on cx and its top at y; returns the left and
-- right edge of the ink. A leading "1" lights only its right-hand segments, so
-- its empty left part is left out of the centring.
local function draw_time(s, cx, y)
  local lead = s:sub(1, 1) == "1" and DW - TH or 0
  local x = cx - (time_width(s) + lead) // 2
  local left = x + lead
  for i = 1, #s do
    local ch = s:sub(i, i)
    if ch == ":" then
      local mid = y + DH // 2 - TH // 2      -- dots straddle the g segment
      g.rect(x + CPAD, mid - DH // 5, TH, TH, 3)
      g.rect(x + CPAD, mid + DH // 5, TH, TH, 3)
    else
      draw_digit(x, y, ch)
    end
    x = x + glyph_w(ch) + GAP
  end
  return left, x - GAP
end

local function face_size()
  local f = SIZES[S.face]
  return f and (g.w() > g.h() and f.wide or f.tall)
end

local function time_height()
  local f = face_size()
  return f and f[4] or DH
end

-- The time in the chosen face, centred on cx with its top at y; returns the
-- left and right edge.
local function draw_face(s, cx, y)
  local f = face_size()
  if not f then return draw_time(s, cx, y) end
  local w = 0
  for ch in s:gmatch(".") do w = w + (ch == ":" and f[3] or f[2]) end
  local x = cx - w // 2
  local left = x
  for ch in s:gmatch(".") do
    g.icon(x, y, f[1] .. (ch == ":" and "colon" or ch == "-" and "minus" or ch), 3)
    x = x + (ch == ":" and f[3] or f[2])
  end
  return left, x
end

-- ---- buttons ---------------------------------------------------------------
-- A framed button, filled when `on`, remembered for on_touch.
local function button(x, y, w, h, label, action, on)
  g.rect(x, y, w, h, 3)
  if not on then g.rect(x + 2, y + 2, w - 4, h - 4, 0) end
  g.text(x + (w - g.textw(label)) // 2, y + (h - g.line_h()) // 2, label, on and 0 or 3)
  S.buttons[#S.buttons + 1] = {x, y, w, h, action}
end

local function button_at(x, y)
  for _, b in ipairs(S.buttons) do
    if x >= b[1] and x < b[1] + b[3] and y >= b[2] and y < b[2] + b[4] then return b end
  end
end

-- Top right, level with the back button, which starts 8 px below the status
-- bar: ascent + descent + 12 px tall, about the line height and 6.
local function corner_button(label, action)
  local w = math.max(104, g.textw(label) + 24)
  button(g.w() - 8 - w, math.max(28, g.line_h() + 6) + 8, w, 42, label, action)
end

-- ---- the alarm -----------------------------------------------------------
local function read_alarm()
  local on, h, mi, days = alarm.get()
  if on ~= nil then S.on, S.h, S.mi, S.days = on, h, mi, days end
end

local function save_alarm() alarm.set(S.on, S.h, S.mi, S.days) end

local function days_text()
  if S.days == 0 then return tr("한 번", "once") end
  if S.days == 127 then return tr("매일", "every day") end
  if S.days == 62 then return tr("평일", "weekdays") end
  if S.days == 65 then return tr("주말", "weekends") end
  local t = {}
  for i = 0, 6 do
    if S.days >> i & 1 == 1 then t[#t + 1] = WEEKDAY[i + 1] end
  end
  return table.concat(t, " ")
end

local function hhmm(h, mi)
  if not S.h12 then return string.format("%02d:%02d", h, mi) end
  local s, mark = time_text({h = h, mi = mi})
  return KO and mark .. " " .. s or s .. " " .. mark
end

-- ---- settings --------------------------------------------------------------
local function change_hour(d) S.h = (S.h + d) % 24; save_alarm() end
local function change_minute(d) S.mi = (S.mi + d) % 60; save_alarm() end

local FACE_NAMES = {seg = tr("7세그", "Segment"), sans = tr("산세리프", "Sans"),
                    serif = tr("세리프", "Serif")}

local function draw_settings()
  local w, h, lh = g.w(), g.h(), g.line_h()
  local wide = w > h
  corner_button(tr("완료", "Done"), function() S.page = "clock" end)
  local title = tr("시계 설정", "Clock settings")
  g.text((w - g.textw(title)) // 2, math.max(28, lh + 6) + 8 + (42 - lh) // 2, title)

  -- One column in portrait, two in landscape: the display, then the alarm.
  local colw = wide and (w - 3 * MARGIN) // 2 or w - 2 * MARGIN
  local rowh, gap = wide and 52 or 56, 8
  local top = math.max(28, lh + 6) + 66

  -- A row's buttons share the width; the name stands above them.
  local function choices(x, y, name, list)
    g.text(x, y, name)
    y = y + lh + 4
    local bw = (colw - (#list - 1) * gap) // #list
    for i, c in ipairs(list) do
      button(x + (i - 1) * (bw + gap), y, bw, rowh, c[1], c[2], c[3])
    end
    return y + rowh + (wide and 10 or 16)
  end
  local function stepper(x, y, name, value, steps)
    local bw = 64
    for i, st in ipairs(steps) do
      local bx = i <= #steps // 2 and x + (i - 1) * (bw + gap)
                 or x + colw - (#steps - i + 1) * bw - (#steps - i) * gap
      button(bx, y, bw, rowh, st[1], st[2])
    end
    local s = value .. name
    g.text(x + (colw - g.textw(s)) // 2, y + (rowh - lh) // 2, s)
    return y + rowh + gap
  end

  local x, y = MARGIN, top
  y = choices(x, y, tr("시간 표시", "Time"), {
    {tr("24시간", "24 h"), function() S.h12 = false; store.set("format", "24") end, not S.h12},
    {tr("12시간", "12 h"), function() S.h12 = true; store.set("format", "12") end, S.h12}})
  local faces = {}
  for i, f in ipairs(FACES) do
    faces[i] = {FACE_NAMES[f], function() S.face = f; store.set("face", f) end, S.face == f}
  end
  y = choices(x, y, tr("숫자 글꼴", "Digits"), faces)

  if wide then x, y = 2 * MARGIN + colw, top end
  y = choices(x, y, tr("알람 ", "Alarm ") .. hhmm(S.h, S.mi) .. ", " .. days_text(), {
    {tr("끄기", "Off"), function() S.on = false; save_alarm() end, not S.on},
    {tr("켜기", "On"), function() S.on = true; save_alarm() end, S.on}})
  y = stepper(x, y, tr("시", " h"), string.format("%02d", S.h), {
    {"-", function() change_hour(-1) end}, {"+", function() change_hour(1) end}})
  y = stepper(x, y, tr("분", " min"), string.format("%02d", S.mi), {
    {"-10", function() change_minute(-10) end}, {"-1", function() change_minute(-1) end},
    {"+1", function() change_minute(1) end}, {"+10", function() change_minute(10) end}})
  local days = {}
  for i = 0, 6 do
    days[i + 1] = {KO and WEEKDAY[i + 1] or WEEKDAY[i + 1]:sub(1, 2), function() S.days = S.days ~ (1 << i); save_alarm() end,
                   S.days >> i & 1 == 1}
  end
  local bw = (colw - 6 * 4) // 7
  for i, d in ipairs(days) do button(x + (i - 1) * (bw + 4), y, bw, rowh, d[1], d[2], d[3]) end
end

-- ---- the clock -------------------------------------------------------------
local function draw_clock()
  local w, h, lh = g.w(), g.h(), g.line_h()
  local cx, th = w // 2, time_height()
  local dy = w > h and (h - th) // 2 or 388 - th // 2

  if not S.full then
    corner_button(tr("설정", "Settings"), function() S.page = "settings" end)
  end

  local c = read_clock()
  S.set_shown = c ~= nil
  local s, mark = time_text(c)
  local left, right = draw_face(s, cx, dy)

  -- 오전/오후 leads the time in Korean; AM/PM trails it in English. In landscape,
  -- where the digits nearly reach the buttons, it goes with the date.
  if mark and w < h then
    local mx = KO and left or (right - g.textw(mark))
    g.text(mx, dy - MARK_GAP - lh, mark, 3)
  end

  local line = c and date_text(c)
      or tr("시간이 설정되지 않았습니다", "Time not set")
  if mark and w > h then line = mark .. ", " .. line end
  local y = dy + th + (w > h and 20 or DATE_GAP)
  g.text(cx - g.textw(line) // 2, y, line, 3)
  if S.on and c then
    line = tr("알람 ", "Alarm ") .. hhmm(S.h, S.mi) .. ", " .. days_text()
    g.text(cx - g.textw(line) // 2, y + lh + 8, line, 3)
  end
end

-- ---- lifecycle -----------------------------------------------------------
function on_show()
  S.h12 = store.get("format", "24") == "12"
  local f = store.get("face", "seg")
  S.face = SIZES[f] and f or "seg"
  S.minute = sys.now() // 60
  S.down = nil
  read_alarm()                  -- it turns itself off after ringing once
  if S.full then sys.fullscreen(true) end   -- back from a page over it
  return true
end

function on_hide()
  S.down = nil
end

function on_tick()
  local m = sys.now() // 60
  if m == S.minute then return false end
  S.minute = m
  if S.page ~= "clock" then return false end
  -- Unset clock: the face stays "--:--", so skip the repaint until it is set.
  return read_clock() ~= nil or S.set_shown
end

function on_draw()
  g.clear(0)
  S.buttons = {}
  if S.page == "settings" then draw_settings() else draw_clock() end
end

function on_touch(x, y, phase)
  if phase == "down" then
    S.down = {x, y, button_at(x, y)}
    return false
  end
  local d = S.down
  if phase ~= "up" or not d then return false end
  S.down = nil
  if d[3] then
    if button_at(x, y) ~= d[3] then return false end
    d[3][5]()
    return true
  end
  -- The face: anywhere else, above the bottom band. Not a drag.
  if S.page ~= "clock" or d[2] >= g.h() - BAND then return false end
  if math.abs(x - d[1]) > SLOP or math.abs(y - d[2]) > SLOP then return false end
  S.full = not S.full
  sys.fullscreen(S.full)
  return true
end
