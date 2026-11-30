//! Typed messages and declarative views for lkjstr Wasm applets.
mod exports;
mod wire;
pub use serde_json::{Value, json};
pub use wire::*;

pub trait Applet: Default {
    const NAME: &'static str;

    fn update(&mut self, message: Message) -> Vec<Effect>;
    fn view(&self) -> View;
}

pub fn dispatch<A: Applet>(state: &mut A, message: Message) -> Reply {
    let init = matches!(message, Message::Init(_));
    if init {
        *state = A::default();
    }
    let effects = state.update(message);
    Reply {
        abi: init.then_some(1),
        name: init.then(|| A::NAME.to_owned()),
        view: state.view(),
        effects,
    }
}

#[doc(hidden)]
pub fn encode_reply<A: Applet>(state: &mut A, input: &[u8]) -> Option<Vec<u8>> {
    let message = serde_json::from_slice(input).ok()?;
    serde_json::to_vec(&dispatch(state, message)).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Example(String);
    impl Applet for Example {
        const NAME: &'static str = "Example";
        fn update(&mut self, message: Message) -> Vec<Effect> {
            if let Message::Event(event) = message {
                self.0 = event.value.as_str().unwrap_or_default().to_owned();
            }
            vec![]
        }

        fn view(&self) -> View {
            View::Text {
                text: self.0.clone(),
                style: TextStyle::Plain,
            }
        }
    }

    #[test]
    fn wire_round_trip_and_reset() -> Result<(), Box<dyn std::error::Error>> {
        let mut state = Example::default();
        for (input, expected_abi, text) in [
            (
                r#"{"init":{"locale":"ja","now_ms":9,"today":0}}"#,
                json!(1),
                "",
            ),
            (
                r#"{"event":{"id":"input","value":"hello"}}"#,
                Value::Null,
                "hello",
            ),
            (r#"{"tick":10}"#, Value::Null, "hello"),
            (
                r#"{"init":{"locale":"en","now_ms":11,"today":0}}"#,
                json!(1),
                "",
            ),
        ] {
            let bytes = encode_reply(&mut state, input.as_bytes()).ok_or("no reply")?;
            let reply: Value = serde_json::from_slice(&bytes)?;
            assert_eq!(reply["abi"], expected_abi);
            assert_eq!(reply["view"]["text"], text);
            assert_eq!(reply["effects"], json!([]));
        }
        Ok(())
    }
}
