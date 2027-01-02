/*
 * Line breaking for the reader.
 *
 * Latin: greedy word wrap at spaces. CJK / Hangul / Kana: break between any two
 * characters. An explicit '\n' forces a break. Long unbreakable runs are hard
 * cut so a line never exceeds max_width.
 */
#pragma once

#include <cstdint>

#include "font.h"

namespace gfx {

struct Line {
    const char* begin = nullptr;  // into the source string
    const char* end   = nullptr;
    int width         = 0;        // pixels
};

// Yields the lines of [begin, end) one at a time, however many there are. How a
// line breaks depends only on where it starts, so wrapping can also begin at the
// start of any line. An empty text is one empty line. The text must outlive the
// Line pointers.
class LineWrapper {
public:
    LineWrapper(const Font& font, const char* begin, const char* end, int max_width)
        : font_(font), p_(begin), end_(end), max_width_(max_width) {}

    bool next(Line& out);   // false after the last line

private:
    const Font& font_;
    const char* p_;         // where the next line starts
    const char* end_;
    int max_width_;
    bool first_ = true;
};

// True if a line break is allowed immediately before/after this codepoint
// (CJK/Hangul/Kana/fullwidth).
bool is_cjk_breakable(uint32_t cp);

}  // namespace gfx
