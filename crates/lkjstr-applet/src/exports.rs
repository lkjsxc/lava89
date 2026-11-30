/// Export the ABI when compiling an ordinary Rust state machine for wasm32.
#[macro_export]
macro_rules! applet {
    ($app:ty) => {
        #[cfg(target_arch = "wasm32")]
        mod lkjstr_applet_exports {
            use super::*;
            struct Abi {
                state: $app,
                input: Vec<u8>,
                reply: Vec<u8>,
            }
            std::thread_local! {
                static ABI: std::cell::RefCell<Abi> = std::cell::RefCell::new(Abi {
                    state: <$app>::default(), input: Vec::new(), reply: Vec::new(),
                });
            }

            #[allow(unsafe_code)]
            #[unsafe(no_mangle)]
            extern "C" fn alloc(len: u32) -> u32 {
                ABI.with_borrow_mut(|abi| {
                    abi.input.resize(len as usize, 0);
                    abi.input.as_mut_ptr() as u32
                })
            }

            #[allow(unsafe_code)]
            #[unsafe(no_mangle)]
            extern "C" fn handle(ptr: u32, len: u32) -> u64 {
                ABI.with_borrow_mut(|abi| {
                    if ptr != abi.input.as_ptr() as u32 || len as usize != abi.input.len() {
                        return 0;
                    }
                    $crate::encode_reply(&mut abi.state, &abi.input)
                        .map(|reply| {
                            abi.reply = reply;
                            ((abi.reply.as_ptr() as u64) << 32) | abi.reply.len() as u64
                        })
                        .unwrap_or(0)
                })
            }
        }
    };
}
