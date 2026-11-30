//! Copy this crate to start an lkjstr applet. See docs/applets.md.
use lkjstr_applet::{Applet, Effect, Message, TextStyle, View, applet};

#[derive(Default)]
pub struct Counter(u32);

impl Applet for Counter {
    const NAME: &'static str = "Counter";
    fn update(&mut self, message: Message) -> Vec<Effect> {
        if let Message::Event(event) = message
            && event.id == "plus"
        {
            self.0 = self.0.saturating_add(1);
        }
        vec![]
    }

    fn view(&self) -> View {
        View::Column {
            children: vec![
                View::Text {
                    text: self.0.to_string(),
                    style: TextStyle::Heading,
                },
                View::Button {
                    id: "plus".into(),
                    label: "+1".into(),
                    disabled: false,
                },
            ],
        }
    }
}

applet!(Counter);
