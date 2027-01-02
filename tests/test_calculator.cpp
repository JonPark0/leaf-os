// apps/calculator/main.lua, run in the firmware's own Lua with a screen that
// notes what is drawn: keys are tapped where they are drawn, and the display is
// read from the characters above (portrait) or beside (landscape) them.
#include <cstdio>
#include <map>
#include <string>
#include <vector>

#include "check.h"
#include "lua.hpp"

namespace {

struct Mark { int x, y; std::string s; };

int screen_w = 480, screen_h = 800;
std::vector<Mark> marks;

int l_w(lua_State* L) { lua_pushinteger(L, screen_w); return 1; }
int l_h(lua_State* L) { lua_pushinteger(L, screen_h); return 1; }
int l_none(lua_State*) { return 0; }
int l_lineh(lua_State* L) { lua_pushinteger(L, 28); return 1; }
int l_textw(lua_State* L) { lua_pushinteger(L, static_cast<int>(luaL_len(L, 1)) * 11); return 1; }
int l_lang(lua_State* L) { lua_pushstring(L, "en"); return 1; }
int l_mark(lua_State* L)
{
    marks.push_back({static_cast<int>(luaL_checkinteger(L, 1)), static_cast<int>(luaL_checkinteger(L, 2)),
                     luaL_checkstring(L, 3)});
    return 0;
}

const std::map<std::string, std::string> kSigns = {
    {"x", "*"}, {"div", "/"}, {"back", "<"}, {"pct", "%"}, {"dot", "."}, {"comma", ","},
    {"plus", "+"}, {"minus", "-"}, {"eq", "="}, {"lp", "("}, {"rp", ")"}};

class Calc {
public:
    explicit Calc(bool wide = false)
    {
        screen_w = wide ? 800 : 480;
        screen_h = wide ? 480 : 800;
        L = luaL_newstate();
        luaL_requiref(L, "_G", luaopen_base, 1);
        luaL_requiref(L, "string", luaopen_string, 1);
        luaL_requiref(L, "math", luaopen_math, 1);
        lua_settop(L, 0);
        const luaL_Reg g[] = {{"w", l_w}, {"h", l_h}, {"clear", l_none}, {"rect", l_none},
                              {"text", l_mark}, {"icon", l_mark}, {"textw", l_textw},
                              {"line_h", l_lineh}, {nullptr, nullptr}};
        luaL_newlib(L, g);
        lua_setglobal(L, "g");
        const luaL_Reg sys[] = {{"lang", l_lang}, {nullptr, nullptr}};
        luaL_newlib(L, sys);
        lua_setglobal(L, "sys");
        ok(luaL_dofile(L, CALCULATOR));
        draw();
    }
    ~Calc() { lua_close(L); }

    // Taps the keys: digits, + - * / . % =, C, < (delete) and b (brackets).
    Calc& keys(const std::string& ks)
    {
        static const std::string kPad = "Cb%/789*456-123+<0.=";
        const int x0 = screen_w > screen_h ? 360 : 16, y0 = screen_w > screen_h ? 52 : 312;
        const int w = screen_w - x0 - 16, h = screen_h - y0 - 44;
        for (char k : ks) {
            const int i = static_cast<int>(kPad.find(k));
            const int x = x0 + w * (2 * (i % 4) + 1) / 8, y = y0 + h * (2 * (i / 4) + 1) / 10;
            touch(x, y, "down");
            touch(x, y, "up");
        }
        draw();
        return *this;
    }
    void touch(int x, int y, const char* phase)
    {
        lua_getglobal(L, "on_touch");
        lua_pushinteger(L, x);
        lua_pushinteger(L, y);
        lua_pushstring(L, phase);
        ok(lua_pcall(L, 3, 0, 0));
    }

    std::string line, value;   // the calculation, and its value or the message
    bool fits = true;

private:
    void ok(int st)
    {
        if (st != LUA_OK) std::printf("    lua: %s\n", lua_tostring(L, -1));
        EXPECT_EQ(st, LUA_OK);
    }
    void draw()
    {
        marks.clear();
        lua_getglobal(L, "on_draw");
        ok(lua_pcall(L, 0, 0, 0));
        line.clear();
        value.clear();
        const bool wide = screen_w > screen_h;
        for (const Mark& m : marks) {
            if (wide ? m.x >= 344 : m.y >= 300) continue;      // a key's label
            if (m.x < 16) fits = false;
            std::string c = m.s;
            if (c[0] == 'b' || c[0] == 's') {
                const auto it = kSigns.find(c.substr(1));
                c = it == kSigns.end() ? c.substr(1) : it->second;
            }
            (m.y < (wide ? 200 : 190) ? line : value) += c;
        }
    }
    lua_State* L;
};

std::string value(const char* keys) { return Calc().keys(keys).value; }

}  // namespace

TEST(starts_at_zero) { Calc c; EXPECT_STREQ(c.line, ""); EXPECT_STREQ(c.value, "0"); }

TEST(precedence_and_brackets)
{
    EXPECT_STREQ(value("2+3*4="), "14");
    EXPECT_STREQ(value("b2+3b*4="), "20");
    EXPECT_STREQ(value("8/4/2="), "1");
    EXPECT_STREQ(value("7-2-1="), "4");
    EXPECT_STREQ(value("2*b3+4="), "14");          // closes at the end
    EXPECT_STREQ(value("2b3b4="), "24");           // 2*(3)*4
}

TEST(minus_as_a_sign)
{
    EXPECT_STREQ(value("-5+2="), "-3");
    EXPECT_STREQ(value("3*-2="), "-6");
    EXPECT_STREQ(value("b-4b*2="), "-8");
}

TEST(binary_fractions_do_not_show)
{
    EXPECT_STREQ(value("0.1+0.2="), "0.3");
    EXPECT_STREQ(value("1.1*1.1="), "1.21");
    EXPECT_STREQ(value("1/3="), "0.333333333333");
    EXPECT_STREQ(value("0.3-0.1-0.2="), "0");
}

TEST(percent)
{
    EXPECT_STREQ(value("200+10%="), "220");
    EXPECT_STREQ(value("200-10%="), "180");
    EXPECT_STREQ(value("200*10%="), "20");
    EXPECT_STREQ(value("50%="), "0.5");
    EXPECT_STREQ(value("100+50*10%="), "105");     // of 50, not of 100
}

TEST(errors_are_told_and_can_be_mended)
{
    Calc c;
    EXPECT_STREQ(c.keys("5/0=").value, "Cannot divide by zero");
    EXPECT_STREQ(c.keys("<2=").value, "2.5");
}

TEST(large_numbers)
{
    EXPECT_STREQ(value("1234567*1000="), "1,234,567,000");
    EXPECT_STREQ(value("999999999999*999999999999="), "9.99999999998e+23");
    EXPECT_STREQ(value("1000000*1000000="), "1,000,000,000,000");
    EXPECT_STREQ(value("123456789012345-1="), "123,456,789,012,344");
    EXPECT_STREQ(value("999999999999999-999999999999998="), "1");
}

TEST(the_line_is_grouped)
{
    Calc c;
    EXPECT_STREQ(c.keys("1234567+1234.5678").line, "1,234,567+1,234.5678");
    EXPECT_STREQ(c.value, "1,235,801.5678");
}

TEST(value_follows_while_typing)
{
    Calc c;
    EXPECT_STREQ(c.keys("12+").value, "12");
    EXPECT_STREQ(c.keys("3").value, "15");
    EXPECT_STREQ(c.keys("*b").value, "15");
}

TEST(after_equals)
{
    Calc c;
    c.keys("2+3=");
    EXPECT_STREQ(c.line, "2+3=");
    EXPECT_STREQ(c.keys("*4").line, "5*4");        // goes on
    EXPECT_STREQ(c.keys("=7").line, "7");          // starts anew
    EXPECT_STREQ(c.keys("=").keys("<").line, "");
}

// Going on from a result uses all of it, not the digits shown.
TEST(a_result_keeps_its_precision)
{
    Calc c;
    c.keys("1/3=*3");
    EXPECT_STREQ(c.line, "0.333333333333*3");
    EXPECT_STREQ(c.value, "1");
    EXPECT_STREQ(Calc().keys("-2/3=*3=").value, "-2");
    EXPECT_STREQ(Calc().keys("1/3=*3<<").keys("3").value, "0.333333333333");   // typed on: as typed
    EXPECT_STREQ(Calc().keys("1/3=0.333333333333*3").value, "0.999999999999");
    EXPECT_STREQ(Calc().keys("1/3=C0.333333333333*3").value, "0.999999999999");
}

TEST(typing_mistakes)
{
    EXPECT_STREQ(Calc().keys("5+*3").line, "5*3");
    EXPECT_STREQ(Calc().keys("5*-+3").line, "5+3");
    EXPECT_STREQ(Calc().keys("+*/5").line, "5");
    EXPECT_STREQ(Calc().keys("1.2.3").line, "1.23");
    EXPECT_STREQ(Calc().keys("007").line, "7");
    EXPECT_STREQ(Calc().keys(".5").line, "0.5");
    EXPECT_STREQ(Calc().keys("%5b").line, "5*(");
    EXPECT_STREQ(Calc().keys("12<<<3").line, "3");
    EXPECT_STREQ(Calc().keys("12+3C").line, "");
}

// 1e+24 then a sign or a digit: the exponent is part of the number.
TEST(typing_on_after_an_exponent)
{
    Calc c;
    c.keys("1000000000000*1000000000000=+1");
    EXPECT_STREQ(c.line, "1e+24+1");
    EXPECT_STREQ(c.keys("<<").line, "1e+24");
    EXPECT_STREQ(c.keys("<").line, "");
}

TEST(a_finger_that_slides_off_types_nothing)
{
    Calc c;
    c.touch(70, 500, "down");
    c.touch(300, 500, "up");
    EXPECT_STREQ(c.keys("").line, "");
}

TEST(long_input_stays_on_the_screen)
{
    for (bool wide : {false, true}) {
        Calc c(wide);
        for (int i = 0; i < 20; ++i) c.keys("123456789.12345+");
        EXPECT_TRUE(c.fits);
        EXPECT_TRUE(c.line.size() > 8);
        c.keys("C-123456789012*1.00000000001=");
        EXPECT_TRUE(c.fits);
    }
}

TEST(landscape)
{
    Calc c(true);
    EXPECT_STREQ(c.keys("12*12=").value, "144");
}
