use irelia::rest::LcuClient;

use crate::lcu_connector::discovery;

pub type DefaultRequestClient = hyper_util::client::legacy::Client<
    hyper_rustls::HttpsConnector<hyper_util::client::legacy::connect::HttpConnector>,
    http_body_util::Full<bytes::Bytes>,
>;

pub type ConnectedLcuClient = LcuClient<DefaultRequestClient>;

/// High-level struct managing the REST connection to the League Client.
pub struct LcuConnection {
    client: ConnectedLcuClient,
}

impl LcuConnection {
    /// Connects to the active League Client using cached credentials/HTTP pool or lightweight discovery.
    pub fn connect() -> Result<Self, String> {
        discovery::connect_lcu_client().map(|client| Self { client })
    }

    /// Connects to the active League Client without blocking Tokio worker threads.
    ///
    /// On a credentials cache hit, returns immediately without calling `spawn_blocking`.
    /// On a cache miss, offloads lockfile/process discovery (`sysinfo` and disk I/O) to `spawn_blocking`.
    pub async fn connect_async() -> Result<Self, String> {
        discovery::connect_lcu_client_async()
            .await
            .map(|client| Self { client })
    }

    pub(super) fn raw_client(&self) -> &ConnectedLcuClient {
        &self.client
    }

    pub(super) fn is_eof_error(err_str: &str) -> bool {
        err_str.contains("unexpected end of file")
            || err_str.contains("Unexpected end of file")
            || err_str.contains("Eof")
            || err_str.contains("EOF")
    }

    pub(super) async fn get_json_opt(
        &self,
        endpoint: &str,
        context: &str,
    ) -> Result<Option<serde_json::Value>, String> {
        self.client.get(endpoint).await.map_err(|err| {
            discovery::maybe_invalidate_on_error(&err);
            format!("Error requesting {}: {:?}", context, err)
        })
    }

    pub(super) async fn get_typed_required<T: serde::de::DeserializeOwned>(
        &self,
        endpoint: &str,
        context: &str,
    ) -> Result<T, String> {
        let response: Option<T> = self.client.get(endpoint).await.map_err(|err| {
            discovery::maybe_invalidate_on_error(&err);
            format!("Error requesting {}: {:?}", context, err)
        })?;
        response.ok_or_else(|| format!("LCU returned an empty response for {}", context))
    }

    pub(super) async fn get_json_required(
        &self,
        endpoint: &str,
        context: &str,
    ) -> Result<serde_json::Value, String> {
        let response = self.get_json_opt(endpoint, context).await?;
        response.ok_or_else(|| format!("LCU returned an empty response for {}", context))
    }

    pub(super) async fn post_json_required(
        &self,
        endpoint: &str,
        payload: &serde_json::Value,
        err_prefix: &str,
        empty_err: &str,
    ) -> Result<serde_json::Value, String> {
        let response: Option<serde_json::Value> =
            self.client.post(endpoint, payload).await.map_err(|err| {
                discovery::maybe_invalidate_on_error(&err);
                format!("{}: {:?}", err_prefix, err)
            })?;

        response.ok_or_else(|| empty_err.to_string())
    }

    pub(super) async fn put_json_required(
        &self,
        endpoint: &str,
        payload: &serde_json::Value,
        err_prefix: &str,
        empty_err: &str,
    ) -> Result<serde_json::Value, String> {
        let response: Option<serde_json::Value> =
            self.client.put(endpoint, payload).await.map_err(|err| {
                discovery::maybe_invalidate_on_error(&err);
                format!("{}: {:?}", err_prefix, err)
            })?;

        response.ok_or_else(|| empty_err.to_string())
    }

    pub(super) async fn put_json_ignoring_eof(
        &self,
        endpoint: &str,
        payload: &serde_json::Value,
        err_prefix: &str,
    ) -> Result<(), String> {
        match self
            .client
            .put::<&serde_json::Value, Option<serde_json::Value>>(endpoint, payload)
            .await
        {
            Ok(_) => Ok(()),
            Err(err) => {
                let err_str = format!("{:?}", err);
                if Self::is_eof_error(&err_str) {
                    Ok(())
                } else {
                    discovery::maybe_invalidate_on_error(&err);
                    Err(format!("{}: {}", err_prefix, err_str))
                }
            }
        }
    }

    pub(super) async fn delete_ignoring_eof(
        &self,
        endpoint: &str,
        err_prefix: &str,
    ) -> Result<(), String> {
        match self
            .client
            .delete::<Option<serde_json::Value>>(endpoint)
            .await
        {
            Ok(_) => Ok(()),
            Err(err) => {
                let err_str = format!("{:?}", err);
                if Self::is_eof_error(&err_str) {
                    Ok(())
                } else {
                    discovery::maybe_invalidate_on_error(&err);
                    Err(format!("{}: {}", err_prefix, err_str))
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_connect_lcu_handles_closed_client_gracefully() {
        // Unless LeagueClientUx.exe is actively running on this machine during test execution,
        // LcuConnection::connect should return an Err result without panicking.
        let connection_res = LcuConnection::connect();
        match connection_res {
            Ok(_) => println!("LCU process was detected during test execution."),
            Err(err) => {
                assert!(!err.is_empty());
                println!(
                    "LCU was not detected (expected when client is closed): {}",
                    err
                );
            }
        }
    }
}
