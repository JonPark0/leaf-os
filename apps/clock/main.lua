-- 시계 / Clock -- a full-screen desk clock for the LEAF OS Lua kit.
--
-- Big HH:MM in 7-segment digits with the date and weekday below. Tap the face
-- to switch between 24 h and 12 h (오전/오후, AM/PM); the choice is kept in
-- .state.txt as  format = 24  or  format = 12.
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
local DW, DH, TH = 86, 176, 20      -- digit width, height, stroke
local GAP = 16                      -- space between glyphs
local CPAD = 6                      -- extra air on each side of the colon
local DY = 300                      -- top of the digits; in landscape they are centred
local MARK_GAP = 20                 -- AM/PM line sits this far above the digits
local DATE_GAP = 40                 -- date line sits this far below them
local BAND = 40                     -- bottom strip shared with the swipe-up
local BACK_W = 120                  -- back button corner: x 8..112, plus margin
local SLOP = 24                     -- a tap may wander this far (px)

-- ---- view state ----------------------------------------------------------
local S = {
  h12 = false,        -- 12 h display
  minute = nil,       -- sys.now() // 60 at the last on_tick check
  set_shown = false,  -- the last on_draw showed a real time (not "--:--")
  lh = 28, w = 480, h = 800,   -- g metrics, refreshed in on_draw
  tap = false, tx = 0, ty = 0, -- a tap in progress on the face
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

-- ---- touch zone ----------------------------------------------------------
-- The face is everything below the status bar, outside the back button
-- corner and above the bottom band. The bar is ascent + descent + 12 px tall
-- (at least 28), so line_h + 12 is an upper bound; the back button runs from
-- bar + 8 to bar + 50.
local function on_face(x, y)
  local bar = math.max(28, S.lh + 12)
  if y < bar or y >= S.h - BAND then return false end
  if x < BACK_W and y < bar + 58 then return false end
  return true
end

-- ---- lifecycle -----------------------------------------------------------
function on_show()
  S.h12 = store.get("format", "24") == "12"
  S.minute = sys.now() // 60
  S.tap = false
  return true
end

function on_hide()
  S.tap = false
end

function on_tick()
  local m = sys.now() // 60
  if m == S.minute then return false end
  S.minute = m
  -- Unset clock: the face stays "--:--", so skip the repaint until it is set.
  return read_clock() ~= nil or S.set_shown
end

function on_draw()
  g.clear(0)
  S.w, S.h, S.lh = g.w(), g.h(), g.line_h()
  local cx = S.w // 2
  local dy = S.w > S.h and (S.h - DH) // 2 or DY

  local c = read_clock()
  S.set_shown = c ~= nil
  local s, mark = time_text(c)
  local left, right = draw_time(s, cx, dy)

  -- 오전/오후 leads the time in Korean; AM/PM trails it in English.
  if mark then
    local mx = KO and left or (right - g.textw(mark))
    g.text(mx, dy - MARK_GAP - S.lh, mark, 3)
  end

  local line = c and date_text(c)
      or tr("시간이 설정되지 않았습니다", "Time not set")
  g.text(cx - g.textw(line) // 2, dy + DH + DATE_GAP, line, 3)
end

function on_touch(x, y, phase)
  if phase == "down" then
    S.tap, S.tx, S.ty = on_face(x, y), x, y
    return false
  end
  if not S.tap then return false end
  if math.abs(x - S.tx) > SLOP or math.abs(y - S.ty) > SLOP then
    S.tap = false                     -- a drag, not a tap
    return false
  end
  if phase ~= "up" then return false end
  S.tap = false
  S.h12 = not S.h12
  store.set("format", S.h12 and "12" or "24")
  return true
end
