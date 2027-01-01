#include "page_app.h"

namespace apps {

void PageApp::setupPage(const AppContext& ctx, const std::string& title, TitleStyle style)
{
    App::onCreate(ctx);
    screen_.setBackground(core::kWhite);

    makeBackButton(back_, ctx);

    style_ = style;
    title_.setFont(ctx.ui_font);
    title_.setText(title);
    title_.setAlign(style == TitleStyle::BesideBack ? ui::Label::Align::Left
                                                    : ui::Label::Align::Center);
    addHeader();
}

void PageApp::onLayout()
{
    back_.setBounds(ui::metrics::backButton());
    switch (style_) {
        case TitleStyle::Centered:     title_.setBounds(ui::metrics::titleCentered()); break;
        case TitleStyle::CenteredWide: title_.setBounds(ui::metrics::titleCentered(240)); break;
        case TitleStyle::BesideBack:   title_.setBounds(ui::metrics::titleBesideBack()); break;
        case TitleStyle::None:         break;
    }
}

void PageApp::addHeader()
{
    screen_.add(&back_);
    if (style_ != TitleStyle::None) screen_.add(&title_);
}

}  // namespace apps
