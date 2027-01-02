#include "text_layout.h"

namespace gfx {

bool is_cjk_breakable(uint32_t cp)
{
    return (cp >= 0x3000 && cp <= 0x30FF) ||   // CJK symbols, kana
           (cp >= 0x3130 && cp <= 0x318F) ||   // Hangul compatibility jamo
           (cp >= 0x3400 && cp <= 0x4DBF) ||   // CJK ext-A
           (cp >= 0x4E00 && cp <= 0x9FFF) ||   // CJK unified
           (cp >= 0xAC00 && cp <= 0xD7A3) ||   // Hangul syllables
           (cp >= 0xF900 && cp <= 0xFAFF) ||   // CJK compat ideographs
           (cp >= 0xFF00 && cp <= 0xFFEF);     // fullwidth forms
}

bool LineWrapper::next(Line& out)
{
    if (p_ >= end_ && !first_) return false;
    first_ = false;

    const char* const begin = p_;
    const char* p = begin;
    int w = 0;                       // width of [begin, p)
    const char* brk = nullptr;       // the last place to break at
    int brk_w = 0;                   // width up to it

    while (p < end_) {
        const char* const at = p;
        const uint32_t cp = utf8_next(p, end_);
        if (cp == 0) break;
        if (cp == '\n') {
            out = {begin, at, w};
            p_ = p;
            return true;
        }

        // Record a break opportunity: after a space, or between CJK chars.
        if (cp == ' ') {
            brk = p;                 // break after the space
            brk_w = w;               // trailing space not counted on this line
        } else if (is_cjk_breakable(cp)) {
            brk = at;                // break before this char
            brk_w = w;
        }

        const int adv = font_.advanceOf(cp);
        if (w + adv > max_width_ && w > 0) {
            if (brk == nullptr || brk == begin) {
                brk = at;            // hard cut before this glyph
                brk_w = w;
            }
            out = {begin, brk, brk_w};
            p_ = brk;
            return true;
        }
        w += adv;
    }

    out = {begin, end_, w};
    p_ = end_;
    return true;
}

}  // namespace gfx
