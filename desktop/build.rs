fn main() {
    println!("cargo:rerun-if-changed=../dist");
    let runners = std::fs::read_dir("../dist")
        .expect("build the checked website before packaging")
        .map(|entry| entry.expect("read packaged asset"))
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| {
            name.strip_prefix("napplet-frame-")
                .and_then(|name| name.strip_suffix(".html"))
                .is_some_and(|hash| {
                    hash.len() == 16
                        && hash
                            .bytes()
                            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                })
        })
        .collect::<Vec<_>>();
    assert_eq!(
        runners.len(),
        1,
        "the web package must contain one napplet runner"
    );
    println!("cargo:rustc-env=LKJSTR_RUNNER_PATH=/{}", runners[0]);
    tauri_build::build();
}
