//! Endpoints for viewing provider addresses and on-demand credentials.
use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::Serialize;

use super::ControlService;

const PROVIDER_KEY_ACCESS_HEADER: &str = "x-haxsd-byok-provider-key-access";

#[derive(Serialize)]
struct RevealedProviderKey {
    api_key: String,
}

#[derive(Serialize)]
struct AccessDenied {
    code: &'static str,
    message: &'static str,
}

pub async fn list(State(service): State<ControlService>) -> Response {
    match service.provider_key_groups().await {
        Ok(groups) => no_store_json(groups),
        Err(error) => no_store_response(error.into_response()),
    }
}

pub async fn reveal(
    State(service): State<ControlService>,
    Path(key_id): Path<String>,
    headers: HeaderMap,
) -> Response {
    let authorized = headers
        .get(PROVIDER_KEY_ACCESS_HEADER)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|token| service.authorizes_provider_key_access(token));
    if !authorized {
        return access_denied();
    }

    match service.provider_api_key(&key_id).await {
        Ok(api_key) => no_store_json(RevealedProviderKey { api_key }),
        Err(error) => no_store_response(error.into_response()),
    }
}

fn access_denied() -> Response {
    no_store_response(
        (
            StatusCode::FORBIDDEN,
            Json(AccessDenied {
                code: "permission_denied",
                message: "provider key access denied",
            }),
        )
            .into_response(),
    )
}

fn no_store_json<T: Serialize>(payload: T) -> Response {
    no_store_response(Json(payload).into_response())
}

fn no_store_response(mut response: Response) -> Response {
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metadata_and_secret_responses_disable_caching() {
        let metadata = no_store_json(Vec::<String>::new());
        let revealed = no_store_json(RevealedProviderKey {
            api_key: "fixture-secret".into(),
        });
        for response in [metadata, revealed] {
            assert_eq!(
                response.headers()[header::CACHE_CONTROL],
                HeaderValue::from_static("no-store")
            );
        }
    }

    #[test]
    fn unauthenticated_reveal_is_forbidden_and_uncached() {
        let response = access_denied();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        assert_eq!(
            response.headers()[header::CACHE_CONTROL],
            HeaderValue::from_static("no-store")
        );
    }
}
