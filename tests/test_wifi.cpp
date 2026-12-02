#include "check.h"
#include "known_networks.h"

using namespace apps::known_networks;

TEST(known_parse_lines)
{
    int lines = 0;
    const auto n = parse("home\tsecret\r\nopen cafe\n\noffice\tp\tw\n", &lines);
    EXPECT_EQ(lines, 3);
    EXPECT_EQ(n.size(), 3u);
    EXPECT_STREQ(n[0].ssid, "home");
    EXPECT_STREQ(n[0].pass, "secret");
    EXPECT_STREQ(n[1].ssid, "open cafe");   // no tab: open network
    EXPECT_STREQ(n[1].pass, "");
    EXPECT_STREQ(n[2].pass, "p\tw");       // only the first tab splits
}

TEST(known_parse_repeats_keep_first_place_last_password)
{
    int lines = 0;
    const auto n = parse("a\t1\nb\t2\na\t3\n\tnossid\n", &lines);
    EXPECT_EQ(lines, 4);
    EXPECT_EQ(n.size(), 2u);
    EXPECT_STREQ(n[0].ssid, "a");
    EXPECT_STREQ(n[0].pass, "3");
    EXPECT_STREQ(n[1].ssid, "b");
}

TEST(known_parse_no_final_newline)
{
    const auto n = parse("home\tsecret");
    EXPECT_EQ(n.size(), 1u);
    EXPECT_STREQ(n[0].pass, "secret");
    EXPECT_EQ(parse("").size(), 0u);
}

TEST(known_format_round_trip)
{
    const std::vector<Net> in = {{"home", "secret"}, {"cafe", ""}};
    EXPECT_STREQ(format(in), "home\tsecret\ncafe\t\n");
    const auto back = parse(format(in));
    EXPECT_EQ(back.size(), 2u);
    EXPECT_STREQ(back[1].ssid, "cafe");
    EXPECT_STREQ(back[1].pass, "");
}

TEST(known_pick_strongest_saved)
{
    const std::vector<Net> known = {{"home", "1"}, {"office", "2"}, {"cafe", ""}};
    const Net* p = pick(known, {"neighbour", "office", "home"}, "");
    EXPECT_TRUE(p != nullptr);
    if (p) EXPECT_STREQ(p->ssid, "office");
}

TEST(known_pick_skips_the_failed_one)
{
    const std::vector<Net> known = {{"home", "1"}, {"office", "2"}};
    const Net* p = pick(known, {"home", "office"}, "home");
    EXPECT_TRUE(p != nullptr);
    if (p) EXPECT_STREQ(p->ssid, "office");
    EXPECT_TRUE(pick(known, {"home"}, "home") == nullptr);
}

TEST(known_pick_none_in_range)
{
    const std::vector<Net> known = {{"home", "1"}};
    EXPECT_TRUE(pick(known, {"neighbour", ""}, "") == nullptr);
    EXPECT_TRUE(pick({}, {"home"}, "") == nullptr);
}

TEST(known_pick_open_network_and_case)
{
    const std::vector<Net> known = {{"Cafe", ""}};
    EXPECT_TRUE(pick(known, {"cafe"}, "") == nullptr);   // case matters
    const Net* p = pick(known, {"Cafe"}, "");
    EXPECT_TRUE(p != nullptr);
    if (p) EXPECT_STREQ(p->pass, "");
}
