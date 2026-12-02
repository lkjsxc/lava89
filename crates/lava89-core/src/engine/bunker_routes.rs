//! Track the two directions of an RPC. A signer may receive and reply on different relays.

#[derive(Clone, Copy, PartialEq, Eq)]
enum Request {
    Connecting,
    Submitted,
    Accepted,
    Unavailable,
}

struct Route {
    request: Request,
    reply: bool,
}

pub struct RpcRoutes(Vec<Route>); // One entry per configured signer relay.

impl RpcRoutes {
    pub fn new(relays: usize) -> Self {
        Self(
            (0..relays)
                .map(|_| Route {
                    request: Request::Connecting,
                    reply: true,
                })
                .collect(),
        )
    }

    pub fn connecting(&self, relay: usize) -> bool {
        self.0[relay].request == Request::Connecting
    }

    pub fn opened(&mut self, relay: usize, subscribed: bool, submitted: bool) {
        self.0[relay] = Route {
            request: if submitted {
                Request::Submitted
            } else {
                Request::Unavailable
            },
            reply: subscribed,
        };
    }

    pub fn acknowledged(&mut self, relay: usize, accepted: bool) {
        if self.0[relay].request == Request::Submitted {
            self.0[relay].request = if accepted {
                Request::Accepted
            } else {
                Request::Unavailable
            };
        }
    }

    pub fn reply_closed(&mut self, relay: usize) {
        self.0[relay].reply = false;
    }

    pub fn disconnected(&mut self, relay: usize) {
        // A previously written request may have reached the signer before the disconnect.
        if self.connecting(relay) {
            self.0[relay].request = Request::Unavailable;
        }
        self.reply_closed(relay);
    }

    pub fn viable(&self) -> bool {
        self.0.iter().any(|route| route.reply)
            && self
                .0
                .iter()
                .any(|route| route.request != Request::Unavailable)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn declines_only_when_a_required_direction_is_exhausted() {
        let mut routes = RpcRoutes::new(3);
        routes.opened(0, true, true);
        routes.opened(1, true, true);
        routes.acknowledged(0, false);
        routes.acknowledged(1, true);
        routes.reply_closed(1);
        routes.disconnected(2);
        assert!(routes.viable(), "reply can arrive over route 0");
        routes.disconnected(0);
        assert!(!routes.viable());
    }

    #[test]
    fn silence_and_disconnect_after_submission_leave_room_for_a_reply() {
        let mut routes = RpcRoutes::new(2);
        routes.opened(0, true, true);
        routes.opened(1, true, true);
        routes.acknowledged(0, false);
        routes.disconnected(1);
        assert!(routes.viable());
    }

    #[test]
    fn explicit_decline_and_failed_handshake_exhaust_request_paths() {
        let mut routes = RpcRoutes::new(2);
        routes.opened(0, true, true);
        routes.disconnected(1);
        assert!(routes.viable());
        routes.acknowledged(0, false);
        assert!(!routes.viable());
    }
}
