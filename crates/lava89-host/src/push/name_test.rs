use super::title_name;

#[test]
fn an_ordinary_name_is_said_as_written() {
    for name in ["Mina", "山田 太郎", "Sam 🦀", "לינה", "a:b", "👨‍👩‍👧‍👦"]
    {
        assert_eq!(title_name(name), name);
    }
}

#[test]
fn a_long_name_leaves_room_for_what_happened() {
    assert_eq!(
        title_name("Sam_Rivera_builds_small_tools_for_the_open_web"),
        "Sam_Rivera_builds_small_tool…"
    );
    assert_eq!(
        title_name("高橋葵（写真と散歩と朝の光と川沿いの道とフィルム）"),
        "高橋葵（写真と散歩と朝の光と…"
    );
    assert!(
        title_name(&format!("a{}", "\u{301}".repeat(5000)))
            .chars()
            .count()
            <= 230
    );
}

#[test]
fn a_padded_paragraph_is_its_first_words() {
    let name = format!(
        "田中さくら{}\n\n**お知らせ:** この名前は長い",
        "\u{3000}".repeat(40)
    );
    assert_eq!(title_name(&name), "田中さくら…");
    let long = "a paragraph that does not fit beside it";
    assert_eq!(title_name(&format!("★\nMio\n{long}")), "Mio…");
    assert_eq!(title_name(&format!(":star:\nMio\n{long}")), "Mio…");
}

#[test]
fn a_name_in_parts_that_fits_is_said_whole() {
    assert_eq!(title_name("Mina Sato\n(parody)"), "Mina Sato (parody)");
    assert_eq!(title_name(":star:\nMio"), "Mio");
    assert_eq!(title_name("Sa\u{200B}m"), "Sa\u{200B}m");
    assert_eq!(title_name("山田\u{3000}太郎"), "山田\u{3000}太郎");
    assert_eq!(title_name("Mina\tSato"), "Mina Sato");
}

#[test]
fn an_emoji_is_never_cut_in_two_and_codes_give_way_to_words() {
    let family = "👩‍💻";
    assert_eq!(
        title_name(&family.repeat(20)),
        format!("{}…", family.repeat(14))
    );
    assert_eq!(
        title_name(&"🇯🇵".repeat(20)),
        format!("{}…", "🇯🇵".repeat(14))
    );
    assert_eq!(title_name("佐藤健二 :neko::neko:"), "佐藤健二");
    assert_eq!(title_name("佐藤健二:neko:"), "佐藤健二");
    assert_eq!(title_name(":neko:"), ":neko:");
    for name in ["Team:Red:Blue", "did:plc:abc"] {
        assert_eq!(title_name(name), name);
    }
}

#[test]
fn a_name_that_draws_nothing_is_empty_and_direction_marks_go() {
    assert_eq!(title_name("\u{3164}\u{200B} \u{2800}"), "");
    assert_eq!(title_name("\u{202E}Mina\u{0007}"), "Mina");
}
