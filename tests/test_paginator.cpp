#include <cstdlib>
#include <string>

#include "check.h"
#include "hal_sys.h"
#include "paginator.h"
#include "text_layout.h"

namespace hal::sys {
void* allocLarge(size_t n) { return std::malloc(n); }
void* allocInternal(size_t n) { return std::malloc(n); }
void  freeBuffer(void* p) { std::free(p); }
}  // namespace hal::sys

namespace {

// A font without glyphs: every character is 10 px wide, every line 20 px high.
struct PlainFont {
    uint8_t blob[32] = {'M', '5', 'F', '1', 1, 0, 1, 0, 16, 0, 4, 0, 0, 0, 20, 0,
                        0, 0, 0, 0, 32, 0, 0, 0, 32, 0, 0, 0, 32, 0, 0, 0};
    gfx::Font font;
    PlainFont() { font.load(blob, sizeof(blob)); }
};

// 10 characters a line, 10 lines a page.
gfx::PageMetrics box()
{
    gfx::PageMetrics m;
    m.width = 100;
    m.height = 200;
    return m;
}

book::MemoryBook bookOf(std::string text)
{
    book::MemoryBook b("t");
    book::TextRun r;
    r.text = std::move(text);
    r.block_start = true;
    b.addRun(std::move(r));
    return b;
}

std::string repeat(const std::string& s, int n)
{
    std::string out;
    for (int i = 0; i < n; ++i) out += s;
    return out;
}

}  // namespace

TEST(long_paragraph_is_paged_to_its_end)
{
    PlainFont f;
    const book::MemoryBook b = bookOf(repeat("abcdefghi ", 5000));   // 5000 lines
    gfx::Paginator p;
    p.paginate(b, f.font, box());
    EXPECT_EQ(p.pageCount(), 500);
    for (int i = 0; i < p.pageCount(); ++i) EXPECT_EQ(p.page(i).offset, uint32_t(i * 100));
}

TEST(long_hangul_paragraph_is_paged_to_its_end)
{
    PlainFont f;
    const book::MemoryBook b = bookOf(repeat("가나다라마바사아자차", 2000));
    gfx::Paginator p;
    p.paginate(b, f.font, box());
    EXPECT_EQ(p.pageCount(), 200);
    EXPECT_EQ(p.page(p.pageCount() - 1).offset, uint32_t(19900));
}

namespace {
std::vector<std::string> wrapped(const std::string& text, size_t from = 0)
{
    PlainFont f;
    std::vector<std::string> out;
    gfx::LineWrapper w(f.font, text.data() + from, text.data() + text.size(), 100);
    for (gfx::Line l; w.next(l);) out.emplace_back(l.begin, l.end);
    return out;
}
}  // namespace

TEST(lines_break_after_spaces_between_hangul_and_at_newlines)
{
    const auto a = wrapped("one two three\n\nabcdefghijklm 가나다라마바사아자차카");
    EXPECT_EQ(a.size(), size_t(6));
    if (a.size() != 6) return;
    EXPECT_STREQ(a[0], "one two ");
    EXPECT_STREQ(a[1], "three");
    EXPECT_STREQ(a[2], "");
    EXPECT_STREQ(a[3], "abcdefghij");
    EXPECT_STREQ(a[4], "klm 가나다라마바");
    EXPECT_STREQ(a[5], "사아자차카");
    EXPECT_EQ(wrapped("").size(), size_t(1));
    EXPECT_EQ(wrapped("a\n").size(), size_t(1));
}

// The reader draws a page from its first line, not from the paragraph's.
TEST(wrapping_from_any_line_gives_the_same_lines)
{
    const std::string text = repeat("a bc 가나 defghijklmnop 다 라마바 qr, stu\n", 40);
    const auto all = wrapped(text);
    PlainFont f;
    gfx::LineWrapper w(f.font, text.data(), text.data() + text.size(), 100);
    size_t i = 0;
    for (gfx::Line l; w.next(l); ++i) {
        const auto rest = wrapped(text, size_t(l.begin - text.data()));
        EXPECT_TRUE(rest == std::vector<std::string>(all.begin() + long(i), all.end()));
    }
}

// A page starts at a byte, so text in another encoding (a count of characters
// is ambiguous there) still moves on from page to page.
TEST(pages_advance_through_malformed_text)
{
    PlainFont f;
    const book::MemoryBook b = bookOf(repeat("\xB0\xA1\xB3\xAA", 1000));
    gfx::Paginator p;
    p.paginate(b, f.font, box());
    EXPECT_EQ(p.pageCount(), 40);
    for (int i = 0; i < p.pageCount(); ++i) EXPECT_EQ(p.page(i).byte, uint32_t(i * 100));
}
