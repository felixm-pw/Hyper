//! Sanitising Matrix `formatted_body` HTML before it reaches the web view.
//!
//! Remote HTML is untrusted. ammonia strips scripts/handlers/unknown tags; we
//! additionally rewrite `<img src="mxc://...">` (custom emoji, Cinny-style
//! `data-mx-emoticon`) to our local media scheme and drop any other image
//! source, so messages can't make the client fetch arbitrary URLs.

use std::borrow::Cow;

use crate::media;

pub fn sanitize(input: &str) -> String {
    let mut builder = ammonia::Builder::default();
    builder
        .add_tags(&["del", "span", "details", "summary"])
        .add_tag_attributes("img", &["data-mx-emoticon", "title"])
        .add_tag_attributes("span", &["data-mx-spoiler"])
        // Reply fallbacks duplicate the quoted message; drop them with content.
        .add_clean_content_tags(&["mx-reply"])
        .add_url_schemes(&["mxc"])
        .attribute_filter(|element, attribute, value| {
            if element == "img" && attribute == "src" {
                return media::plain_url(value).map(Cow::Owned);
            }
            Some(value.into())
        });
    builder.clean(input).to_string()
}
