//! Endpoints for viewing provider addresses and on-demand credentials.
use axum::{
    extract::{Path, State},
    http::{header, HeaderValue},
    response::{IntoResponse, Response},
    Json,
};
use serde::Serialize;

use crate::Result;

use super::{ControlService, ProviderKeyGroup};

#[derive(Serialize)]
struct RevealedProviderKey {
    api_key: String,
}

pub async fn list(State(service): State<ControlService>) -> Result<Json<Vec<ProviderKeyGroup>>> {
    Ok(Json(service.provider_key_groups().await?))
}

pub async fn reveal(
    State(service): State<ControlService>,
    Path(key_id): Path<String>,
) -> Result<Response> {
    let api_key = service.provider_api_key(&key_id).await?;
    Ok(no_store_json(RevealedProviderKey { api_key }))
}

fn no_store_json<T: Serialize>(payload: T) -> Response {
    let mut response = Json(payload).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn revealed_key_response_disables_caching() {
        let response = no_store_json(RevealedProviderKey {
            api_key: "fixture-secret".into(),
        });
        assert_eq!(
            response.headers()[header::CACHE_CONTROL],
            HeaderValue::from_static("no-store")
        );
    }
}
