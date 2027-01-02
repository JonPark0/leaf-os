-- 계산기 / Calculator -- arithmetic with precedence, brackets and percent.
--
-- The line being typed shows small, its value so far large below it. "=" ends
-- the calculation: an operator then goes on from the result, a digit starts a
-- new one. Percent works as on a pocket calculator: 200 + 10 % is 220, and
-- anywhere else x % is x / 100.

local KO = sys.lang() == "ko"
local function tr(ko, en) return KO and ko or en end

local MAX_LEN, MAX_DIGITS = 120, 15

local S = {
  e = "",             -- the calculation, e.g. "12+3*(4-1)"
  done = nil,         -- after "=": the calculation the result in `e` came from
  ans = nil,          -- {text, value} of that result, which has more digits than it shows
  v = 0,              -- its value so far, or nil and why:
  why = nil,          -- "zero" (division by zero) or "big"
  down = nil,         -- the key a finger went down on
}

-- ---- arithmetic -------------------------------------------------------------
-- The value of a complete calculation; nil and "zero", "big" or "syntax".
-- Brackets left open close at the end.
local function evaluate(e)
  local i, why = 1, nil
  local sum

  -- Next to nothing left of two fractions is their rounding: 0.3-0.1-0.2 is 0.
  local function add(a, b)
    local r = a + b
    if math.abs(r) < 1e-15 * math.abs(a) and (a % 1 ~= 0 or b % 1 ~= 0) then return 0.0 end
    return r
  end

  local function number()
    local a = S.ans
    if a and i == 1 and e:sub(1, #a[1]) == a[1] and not e:find("^[%d.e]", #a[1] + 1) then
      i = #a[1] + 1
      return a[2]
    end
    local s = e:match("^%d+%.?%d*e[+-]%d+", i) or e:match("^%d+%.?%d*", i)
    if not s then return nil end
    i = i + #s
    return tonumber(s) + 0.0
  end

  local function atom()
    local v = number()
    if v then                              -- a number, or a result with its sign
    elseif e:sub(i, i) == "-" then
      i = i + 1
      local r, p = atom()
      return r and -r, p
    elseif e:sub(i, i) == "(" then
      i = i + 1
      v = sum()
      if not v then return nil end
      if e:sub(i, i) == ")" then i = i + 1
      elseif i <= #e then return nil end
    else
      return nil
    end
    local pct = false
    while e:sub(i, i) == "%" do i, v, pct = i + 1, v / 100, true end
    return v, pct
  end

  local function product()
    local v, pct = atom()
    while v do
      local op = e:sub(i, i)
      if op ~= "*" and op ~= "/" then break end
      i, pct = i + 1, false
      local r = atom()
      if not r then return nil end
      if op == "/" and r == 0 then why = "zero" return nil end
      if op == "*" then v = v * r else v = v / r end
    end
    return v, pct
  end

  function sum()
    local v = product()
    while v do
      local op = e:sub(i, i)
      if op ~= "+" and op ~= "-" then break end
      i = i + 1
      local r, pct = product()
      if not r then return nil end
      if pct then r = v * r end            -- a percentage of what stands before it
      v = add(v, op == "+" and r or -r)
    end
    return v
  end

  local v = sum()
  if not v or i <= #e then return nil, why or "syntax" end
  if v ~= v or v == math.huge or v == -math.huge then return nil, "big" end
  return v
end

-- A number as the calculation holds it: a whole one of up to 15 digits as it is,
-- any other to 12 digits, which hides the last bits of binary fractions
-- (0.1 + 0.2 is 0.3).
local function plain(v)
  if v == 0 then return "0" end
  if v % 1 == 0 and math.abs(v) < 1e15 then return (string.format("%.0f", v)) end
  return (string.format("%.12g", v))
end

-- Thousands separators in the whole part.
local function grouped(s)
  local sign, int, rest = s:match("^(-?)(%d+)(.*)$")
  if not int then return s end
  int = int:reverse():gsub("(%d%d%d)", "%1,"):reverse():gsub("^,", "")
  return sign .. int .. rest
end

-- ---- typing -----------------------------------------------------------------
-- The calculation without what is not finished: operators and open brackets at
-- its end.
local function complete(e) return (e:gsub("[-+*/(]+$", "")) end

local function update()
  local e = complete(S.e)
  if e == "" then S.v, S.why = 0, nil return end
  S.v, S.why = evaluate(e)
end

local function press(k)
  if k == "C" then
    S.e, S.done, S.ans = "", nil, nil
  elseif k == "<" then
    if S.done then S.e, S.done, S.ans = "", nil, nil
    else
      local number = S.e:match("[%d.]+e[+-]%d+$")       -- a result such as 1e+20
      S.e = S.e:sub(1, -(number and #number or 1) - 1)
    end
  elseif k == "=" then
    local e = complete(S.e)
    if e == "" or S.done then return end
    local v = evaluate(e)
    if not v then return end                            -- the reason is on screen
    S.done, S.e = e, plain(v)
    S.ans = {S.e, v}
  elseif k:match("[%d.]") then
    if S.done then S.e, S.done, S.ans = "", nil, nil end
    if #S.e >= MAX_LEN then return end
    if S.e:match("e[+-]%d+$") then return end
    if S.e:match("[)%%]$") then S.e = S.e .. "*" end
    local n = S.e:match("[%d.]*$")
    if k == "." then
      if n:find(".", 1, true) then return end
      S.e = S.e .. (n == "" and "0." or ".")
    elseif n == "0" then
      S.e = S.e:sub(1, -2) .. k
    elseif #(n:gsub("%.", "")) < MAX_DIGITS then
      S.e = S.e .. k
    end
  else
    S.done = nil
    if #S.e >= MAX_LEN then return end
    local value = S.e:match("[%d.)%%]$") ~= nil         -- it ends in a value
    if k == "()" then
      local _, opened = S.e:gsub("%(", "")
      local _, closed = S.e:gsub("%)", "")
      if value and opened > closed then S.e = S.e .. ")"
      else S.e = S.e .. (value and "*(" or "(") end
    elseif k == "%" then
      if value then S.e = S.e .. "%" end
    elseif value then
      S.e = S.e .. k
    elseif k == "-" then
      -- A sign after nothing, a bracket, "*" or "/"; otherwise it replaces "+".
      if S.e:match("[*/(]$") or S.e == "" then S.e = S.e .. "-"
      elseif S.e:match("%+$") then S.e = S.e:sub(1, -2) .. "-" end
    else
      local before = S.e:gsub("[-+*/]+$", "")
      if before:match("[%d.)%%]$") then S.e = before .. k end
    end
  end
  update()
end

-- ---- layout -----------------------------------------------------------------
local KEYS = {
  {"C", "()", "%", "/"},
  {"7", "8", "9", "*"},
  {"4", "5", "6", "-"},
  {"1", "2", "3", "+"},
  {"<", "0", ".", "="},
}
local GAP = 8

-- The keypad's box: the lower part of a portrait screen, the right half of a
-- landscape one. The bottom 40 px belong to the system's swipe up.
local function pad()
  local w, h = g.w(), g.h()
  if w > h then return 360, 52, w - 360 - 16, h - 52 - 44 end
  return 16, 312, w - 32, h - 312 - 44
end

local function key_box(row, col)
  local x, y, w, h = pad()
  local kw, kh = (w - 3 * GAP) // 4, (h - 4 * GAP) // 5
  return x + (col - 1) * (kw + GAP), y + (row - 1) * (kh + GAP), kw, kh
end

local function key_at(px, py)
  for r = 1, 5 do
    for c = 1, 4 do
      local x, y, w, h = key_box(r, c)
      if px >= x and px < x + w and py >= y and py < y + h then return KEYS[r][c] end
    end
  end
end

-- ---- drawing ----------------------------------------------------------------
-- Digits and signs from icon.m5i (Nanum Gothic, made by tools/icongen/
-- glyphs.py), in two sizes. Their widths, as that tool prints them:
local WIDTH = {
  b = {["0"] = 34, ["1"] = 34, ["2"] = 34, ["3"] = 34, ["4"] = 34, ["5"] = 34, ["6"] = 34, ["7"] = 34, ["8"] = 34, ["9"] = 34, comma = 17, dot = 17, minus = 20, plus = 37, e = 31},
  s = {["0"] = 21, ["1"] = 21, ["2"] = 21, ["3"] = 21, ["4"] = 21, ["5"] = 21, ["6"] = 21, ["7"] = 21, ["8"] = 21, ["9"] = 21, comma = 10, dot = 10, minus = 12, plus = 22, e = 19, eq = 22, lp = 12, rp = 12, pct = 37, C = 23, x = 20, div = 22, back = 32},
}
local HEIGHT = {b = 70, s = 42}

local NAME = {["*"] = "x", ["/"] = "div", ["<"] = "back", ["%"] = "pct", ["."] = "dot",
              [","] = "comma", ["+"] = "plus", ["-"] = "minus", ["="] = "eq",
              ["("] = "lp", [")"] = "rp"}

local function glyph_w(size, ch) return WIDTH[size][NAME[ch] or ch] end

local function text_w(size, s)
  local w = 0
  for ch in s:gmatch(".") do w = w + glyph_w(size, ch) end
  return w
end

local function text(size, x, y, s, ink)
  for ch in s:gmatch(".") do
    g.icon(x, y, size .. (NAME[ch] or ch), ink)
    x = x + glyph_w(size, ch)
  end
end

-- The calculation for reading: grouped numbers, spaces as the signs have room.
local function pretty(e)
  return (e:gsub("[%d.]+e?[+-]?%d*", function(n)
    -- "12+3" also matches up to the "3": only an exponent keeps its sign.
    if n:find("e", 1, true) then return n end
    local a, rest = n:match("^([%d.]+)(.*)$")
    return grouped(a) .. rest:gsub("%d+$", grouped)
  end))
end

local function draw_display()
  local w, h = g.w(), g.h()
  local wide = w > h
  local x, right = 24, wide and 336 or w - 24
  local ey, vy = wide and 130 or 132, wide and 220 or 204

  -- The calculation, its end if it does not fit.
  local e = pretty(S.done and S.done .. "=" or S.e)
  while text_w("s", e) > right - x do e = e:sub(2) end
  text("s", right - text_w("s", e), ey, e)

  if S.v then
    local v = grouped(plain(S.v))
    if text_w("s", v) > right - x then v = string.format("%.9g", S.v) end
    local size = text_w("b", v) <= right - x and "b" or "s"
    text(size, right - text_w(size, v), vy + (size == "b" and 0 or 16), v)
  else
    local m = S.why == "zero" and tr("0으로 나눌 수 없습니다", "Cannot divide by zero")
           or S.why == "big" and tr("너무 큰 수입니다", "The number is too large")
           or tr("계산할 수 없습니다", "Cannot calculate this")
    g.text(right - g.textw(m), vy + 16, m)
  end
end

function on_draw()
  g.clear()
  draw_display()
  for r = 1, 5 do
    for c = 1, 4 do
      local k = KEYS[r][c]
      local x, y, w, h = key_box(r, c)
      g.rect(x, y, w, h)
      if k ~= "=" then g.rect(x + 2, y + 2, w - 4, h - 4, 0) end
      text("s", x + (w - text_w("s", k)) // 2, y + (h - HEIGHT.s) // 2, k, k == "=" and 0 or 3)
    end
  end
end

function on_touch(x, y, phase)
  if phase == "down" then S.down = key_at(x, y) return false end
  if phase ~= "up" then return false end
  local k = S.down
  S.down = nil
  if not k or key_at(x, y) ~= k then return false end
  press(k)
  return true
end

function on_show() return true end
