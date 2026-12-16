#![doc = "Pure, natively testable core of lava89: event store, \
request orchestration, relay scoring and timelines. No browser APIs here."]

pub mod actions;
pub mod article;
pub mod cache;
pub mod calendar;
mod comments;
pub mod content;
pub mod kinds;
pub mod napplet;
pub mod optimizer;
pub mod pagination;
pub mod persistence;
pub mod plan;
pub mod prefetch;
pub mod relays;
pub mod requests;
pub mod store;
pub mod timeline;
pub mod view;

pub use view::{LauncherChoice, View, launcher_choices};

pub mod appearance;
pub mod reactions;
pub mod route;
pub mod words;

pub mod reading;

pub mod addresses;

mod words_extra;

mod words_format;

mod words_errors;

pub mod engine;
