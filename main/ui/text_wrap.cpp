#include "text_wrap.h"

namespace ui::text {

std::vector<Line> wrap(const std::vector<std::string>& paragraphs, int width,
                       const Measure& measure)
{
    std::vector<Line> out;
    for (const std::string& p : paragraphs) {
        if (p.empty()) {
            out.push_back({"", true});
            continue;
        }
        size_t start = 0;
        while (start < p.size()) {
            size_t end = start, after_space = std::string::npos;
            while (end < p.size()) {
                size_t next = end + static_cast<size_t>(u8len(static_cast<unsigned char>(p[end])));
                if (next > p.size()) next = p.size();
                if (measure(p.c_str() + start, static_cast<int>(next - start)) > width) break;
                if (p[end] == ' ') after_space = next;
                end = next;
            }
            if (end < p.size() && after_space != std::string::npos && after_space > start)
                end = after_space;                       // break after the last space
            if (end == start) {                          // not even one scalar fits
                end = start + static_cast<size_t>(u8len(static_cast<unsigned char>(p[start])));
                if (end > p.size()) end = p.size();
            }
            size_t text_end = end;
            while (text_end > start && p[text_end - 1] == ' ') --text_end;   // no trailing blanks
            out.push_back({p.substr(start, text_end - start), false});
            start = end;
            while (start < p.size() && p[start] == ' ') ++start;            // nor leading ones
        }
    }
    return out;
}

std::vector<size_t> paginate(const std::vector<Line>& lines, int line_h, int gap_h, int page_h)
{
    std::vector<size_t> starts;
    size_t i = 0;
    while (i < lines.size() && lines[i].gap) ++i;
    starts.push_back(i);
    int used = 0;
    for (; i < lines.size(); ++i) {
        const int h = lines[i].gap ? gap_h : line_h;
        if (used > 0 && used + h > page_h) {
            if (lines[i].gap) {                          // a gap would open the page: skip it
                while (i < lines.size() && lines[i].gap) ++i;
                if (i == lines.size()) break;
            }
            starts.push_back(i);
            used = 0;
        }
        used += lines[i].gap ? gap_h : line_h;
    }
    return starts;
}

size_t fitPrefix(const std::string& s, int avail, int suffix_w, const Measure& measure)
{
    if (measure(s.c_str(), static_cast<int>(s.size())) <= avail) return s.size();
    size_t n = s.size();
    while (n > 0) {
        --n;
        while (n > 0 && (static_cast<unsigned char>(s[n]) & 0xC0) == 0x80) --n;
        if (measure(s.c_str(), static_cast<int>(n)) + suffix_w <= avail) break;
    }
    return n;
}

size_t fitSuffixStart(const std::string& s, int avail, int prefix_w, const Measure& measure)
{
    if (measure(s.c_str(), static_cast<int>(s.size())) <= avail) return 0;
    size_t start = 0;
    while (start < s.size()) {
        start += static_cast<size_t>(u8len(static_cast<unsigned char>(s[start])));
        if (start >= s.size()) return s.size();
        if (prefix_w + measure(s.c_str() + start, static_cast<int>(s.size() - start)) <= avail)
            break;
    }
    return start;
}

namespace {
// How much of the text a line holds, counted so that two wraps of the same
// paragraphs agree: bytes other than spaces, which a break may drop.
size_t weight(const Line& l)
{
    if (l.gap) return 1;
    size_t n = 0;
    for (char c : l.text) n += c != ' ';
    return n;
}
}  // namespace

int pageHolding(const std::vector<Line>& old_lines, size_t old_line,
                const std::vector<Line>& lines, const std::vector<size_t>& starts)
{
    size_t before = 0;
    for (size_t i = 0; i < old_line && i < old_lines.size(); ++i) before += weight(old_lines[i]);

    size_t line = 0;
    for (size_t end = 0; line < lines.size(); ++line) {
        end += weight(lines[line]);
        if (end > before) break;
    }
    int page = 0;
    while (page + 1 < static_cast<int>(starts.size()) && starts[static_cast<size_t>(page) + 1] <= line) ++page;
    return page;
}

}  // namespace ui::text
