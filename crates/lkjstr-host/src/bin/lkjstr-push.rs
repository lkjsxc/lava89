//! Optional Web Push service. Diagnostics contain no request data.
use lkjstr_host::push::Config;

#[tokio::main(worker_threads = 4)]
async fn main() {
    if run().await.is_err() {
        eprintln!("push service failed");
        std::process::exit(1);
    }
}

async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let config = Config::from_env()?;
    let listener = tokio::net::TcpListener::bind(config.bind).await?;
    axum::serve(listener, lkjstr_host::push::app(config)?).await?;
    Ok(())
}
