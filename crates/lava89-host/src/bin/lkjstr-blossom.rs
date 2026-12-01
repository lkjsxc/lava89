//! Optional, allowlisted napplet artifact storage.
use std::{net::SocketAddr, path::PathBuf};

#[tokio::main(worker_threads = 2)]
async fn main() {
    if run().await.is_err() {
        eprintln!("blossom service failed");
        std::process::exit(1);
    }
}

async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let bind: SocketAddr = std::env::var("LKJSTR_BLOSSOM_BIND")
        .unwrap_or_else(|_| "127.0.0.1:18882".into())
        .parse()?;
    if !bind.ip().is_loopback() {
        return Err("loopback bind required".into());
    }
    let root = PathBuf::from(std::env::var("LKJSTR_BLOSSOM_STATE")?);
    let listener = tokio::net::TcpListener::bind(bind).await?;
    axum::serve(listener, lava89_host::blossom::app(root)?).await?;
    Ok(())
}
