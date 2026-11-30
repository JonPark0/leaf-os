#include "check.h"
#include "pack_text.h"

using namespace core::pack_text;

TEST(signature_reads_like_printf)
{
    EXPECT_STREQ(signature("%04d %s %%"), "ds");
    EXPECT_STREQ(signature("%d%%"), "d");
    EXPECT_STREQ(signature("plain"), "");
    EXPECT_STREQ(signature("30% or more"), "o");   // printf would see "% o"
    EXPECT_STREQ(signature("100%"), "!");
    EXPECT_STREQ(signature("%lu %zu"), "uu");
}

TEST(conversion_as_this_firmware_writes_them)
{
    EXPECT_TRUE(hasConversion("Author: %s"));
    EXPECT_TRUE(hasConversion("Synced %04d-%02d"));
    EXPECT_TRUE(hasConversion("Size: %u KB"));
    EXPECT_TRUE(hasConversion("Downloading %d%%"));
    EXPECT_TRUE(!hasConversion("Charge the battery to 30% or more"));
    EXPECT_TRUE(!hasConversion("배터리를 30% 이상 충전해 주세요"));
    EXPECT_TRUE(!hasConversion("100%% sure"));
    EXPECT_TRUE(!hasConversion("plain"));
}

TEST(format_keys_need_the_same_conversions)
{
    // Named _FMT.
    EXPECT_TRUE(acceptable("QS_STATUS_FMT", "Battery %s · %s", "バッテリー %s · %s"));
    EXPECT_TRUE(!acceptable("QS_STATUS_FMT", "Battery %s · %s", "バッテリー %s"));
    // Not named _FMT, but a format all the same (the built-in has %d).
    EXPECT_TRUE(acceptable("LUA_NEEDS_FIRMWARE", "Needs API %d. (This one has %d.)",
                           "API %d が必要です。(現在 %d)"));
    EXPECT_TRUE(!acceptable("LUA_NEEDS_FIRMWARE", "Needs API %d. (This one has %d.)",
                            "API %s が必要です"));
    EXPECT_TRUE(!acceptable("STORE_AUTHOR", "Author: %s", "作者: %s %n"));
    EXPECT_TRUE(!acceptable("STORE_SIZE", "Size: %u KB", "サイズ: % s KB"));
    // Not a format: any text goes, a '%' included.
    EXPECT_TRUE(acceptable("UPD_LOW_BATTERY", "Charge the battery to 30% or more",
                           "バッテリーを30%以上充電してください"));
    EXPECT_TRUE(acceptable("SAVE", "Save", "保存"));
}

TEST(unescape_makes_line_breaks)
{
    EXPECT_STREQ(unescape("a\\nb"), "a\nb");
    EXPECT_STREQ(unescape("no breaks"), "no breaks");
    EXPECT_STREQ(unescape("ends\\"), "ends\\");
    EXPECT_STREQ(unescape("C:\\path"), "C:\\path");
}
