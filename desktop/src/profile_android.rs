//! The separate Android transfer Activity owns the closed-profile file lock.
//! No secret-bearing data or file contents cross the native bridge.
use super::profile_archive as archive;
use jni::{
    JNIEnv,
    objects::{JObject, JString},
    sys::{JNI_FALSE, JNI_TRUE, jboolean},
};
use std::path::PathBuf;
use zeroize::Zeroizing;

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_lkjsxc_lava89_TransferActivity_nativeTransfer(
    mut env: JNIEnv,
    _activity: JObject,
    export: jboolean,
    profile: JString,
    file: JString,
    password: JString,
) -> jboolean {
    let result = (|| -> Option<()> {
        let profile = PathBuf::from(String::from(env.get_string(&profile).ok()?));
        let file = PathBuf::from(String::from(env.get_string(&file).ok()?));
        let password = Zeroizing::new(String::from(env.get_string(&password).ok()?));
        if export == JNI_TRUE {
            archive::export(&profile, &file, password.as_bytes()).ok()?;
        } else {
            archive::import(&file, &profile, password.as_bytes()).ok()?;
        }
        Some(())
    })();
    if result.is_some() {
        JNI_TRUE
    } else {
        JNI_FALSE
    }
}
