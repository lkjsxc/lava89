use super::*;

impl Watcher {
    pub(super) fn replan(&mut self, service: &Service, frames: &mpsc::Sender<Delivery>, at: u64) {
        let mut plan = routes(&self.accounts, &service.config.relays);
        for (author, profile) in &self.profiles {
            if profile.deadline > at
                && let Some(route) = plan.get_mut(&profile.relay)
            {
                route.profiles.push(author.clone());
            }
        }
        // Release removed tasks before starting replacements, even at the connection cap.
        self.sockets.retain(|url, _| plan.contains_key(url));
        for (url, next) in plan {
            if let Some(socket) = self.sockets.get(&url) {
                socket.plan.send_if_modified(|current| {
                    if *current == next {
                        false
                    } else {
                        *current = next;
                        true
                    }
                });
            } else {
                let (plan, changes) = watch::channel(next);
                let slots = service.relay_slots.clone();
                let (url_for_task, fixture, frames) =
                    (url.clone(), service.config.fixture, frames.clone());
                let task = tokio::spawn(async move {
                    let Ok(_slot) = slots.acquire_owned().await else {
                        return;
                    };
                    relay::run(url_for_task, fixture, changes, frames).await;
                });
                self.sockets.insert(url, Socket { plan, task });
            }
        }
    }
}

impl Account {
    pub(super) fn relay_list(&mut self, mut event: NostrEvent, fixture: bool) -> bool {
        let target = if event.kind == 10050 {
            &mut self.inbox
        } else {
            &mut self.routes
        };
        if !newer(&event, target.as_ref().map(|(old, _)| old)) {
            return false;
        }
        let urls = if event.kind == 10050 {
            policy::tag_values(&event, "relay")
                .filter_map(lava89_protocol::normalize_relay_url)
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect()
        } else {
            parse_relay_list_suggestions(&event)
                .into_iter()
                .filter(|r| r.read)
                .map(|r| r.relay_url)
                .collect::<Vec<_>>()
        };
        let urls = urls
            .into_iter()
            .filter(|r| config::relay_url(r, fixture).is_some())
            .take(MAX_RELAYS)
            .collect();
        event.content = String::new();
        event.tags = vec![];
        *target = Some((event, urls));
        true
    }
}

fn routes(accounts: &BTreeMap<String, Account>, defaults: &[String]) -> BTreeMap<String, Plan> {
    if accounts.is_empty() {
        return BTreeMap::new();
    }
    let preferences: BTreeMap<_, _> = accounts
        .iter()
        .filter_map(|(key, account)| {
            let routes = preferences(account, defaults);
            (!routes.is_empty()).then_some((key, routes))
        })
        .collect();
    let mut selected: BTreeSet<_> = defaults.iter().cloned().collect();
    for n in 0..MAX_RELAYS {
        for routes in preferences.values() {
            if selected.len() == MAX_CONNECTIONS {
                break;
            }
            if let Some((url, _, _)) = routes.get(n) {
                selected.insert((*url).clone());
            }
        }
    }
    let mut plans = selected
        .into_iter()
        .map(|url| (url, Plan::default()))
        .collect::<BTreeMap<_, _>>();
    for (key, wanted) in preferences {
        let assigned: BTreeSet<_> = wanted
            .iter()
            .filter(|(url, _, _)| plans.contains_key(*url))
            .map(|(url, _, _)| *url)
            .collect();
        let public_fallback = wanted.iter().any(|(_, public, _)| *public)
            && !wanted
                .iter()
                .any(|(url, public, _)| *public && assigned.contains(url));
        let gift_fallback = wanted.iter().any(|(_, _, gift)| *gift)
            && !wanted
                .iter()
                .any(|(url, _, gift)| *gift && assigned.contains(url));
        // Use one known fallback under global saturation, counting it toward the account cap.
        let fallback = (public_fallback || gift_fallback)
            .then(|| defaults.first())
            .flatten();
        let active: BTreeSet<_> = assigned.into_iter().chain(fallback).collect();
        let discovery_slots = MAX_RELAYS.saturating_sub(active.len());
        for url in defaults
            .iter()
            .filter(|url| !active.contains(url))
            .take(discovery_slots)
        {
            if let Some(plan) = plans.get_mut(url) {
                plan.discovery.push(key.clone());
            }
        }
        for url in active {
            let Some(plan) = plans.get_mut(url) else {
                continue;
            };
            plan.discovery.push(key.clone());
            let (_, public, gift) = wanted
                .iter()
                .find(|(known, _, _)| *known == url)
                .copied()
                .unwrap_or((url, false, false));
            if public || (public_fallback && fallback == Some(url)) {
                plan.listening.push(key.clone());
            }
            if gift || (gift_fallback && fallback == Some(url)) {
                plan.gifts.push(key.clone());
            }
        }
    }
    plans.retain(|_, plan| !plan.discovery.is_empty());
    plans
}

fn preferences<'a>(account: &'a Account, defaults: &'a [String]) -> Vec<(&'a String, bool, bool)> {
    let base = account
        .routes
        .as_ref()
        .map(|(_, urls)| urls.as_slice())
        .filter(|urls| !urls.is_empty())
        .unwrap_or(defaults);
    let inbox = account
        .inbox
        .as_ref()
        .map(|(_, urls)| urls.as_slice())
        .filter(|urls| !urls.is_empty())
        .unwrap_or(base);
    let mask = account
        .devices
        .iter()
        .fold(0, |mask, device| mask | device.kinds);
    let gift_bit = policy::kind_bit(policy::MESSAGE).unwrap_or_default();
    let public = if mask & !gift_bit != 0 { base } else { &[] };
    let gifts = if mask & gift_bit != 0 { inbox } else { &[] };
    // Interleave public and gift-wrap candidates, preferring both kinds of
    // primary route before spending capacity on redundant relays.
    let mut routes = Vec::new();
    for n in 0..MAX_RELAYS {
        for url in [public.get(n), gifts.get(n)].into_iter().flatten() {
            if !routes.iter().any(|(known, _, _)| *known == url) {
                routes.push((url, public.contains(url), gifts.contains(url)));
            }
            if routes.len() == MAX_RELAYS {
                return routes;
            }
        }
    }
    routes
}

#[cfg(test)]
#[path = "watcher_routes_test.rs"]
mod tests;
