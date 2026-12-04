use super::Clients;
use crate::engine::protocol::Output;

impl Clients {
    pub fn output(&self, mut out: Output) -> Vec<(u64, Output)> {
        let key = match &mut out {
            Output::LiveArrival { .. } => {
                return self.clients.keys().map(|id| (*id, out.clone())).collect();
            }
            Output::Rows { sub, .. }
            | Output::Patch { sub, .. }
            | Output::Fresh { sub, .. }
            | Output::TimeWindow { sub, .. }
            | Output::Status { sub, .. }
            | Output::Diagnostics { sub, .. }
            | Output::Visibility { sub, .. } => sub,
            Output::Sign { req, .. }
            | Output::PublishSigned { req, .. }
            | Output::PublishFallback { req }
            | Output::Delivery { req, .. }
            | Output::Result { req, .. }
            | Output::Error { req: Some(req), .. } => req,
            Output::Error { req: None, .. } => {
                return self.clients.keys().map(|id| (*id, out.clone())).collect();
            }
        };
        let Some((id, local)) = key.split_once(':') else {
            return vec![];
        };
        let Ok(id) = id.parse::<u64>() else {
            return vec![];
        };
        if !self.clients.contains_key(&id) {
            return vec![];
        }
        *key = local.to_owned();
        vec![(id, out)]
    }
}
