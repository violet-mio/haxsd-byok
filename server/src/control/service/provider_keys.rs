use std::collections::HashMap;

use serde::Serialize;
use url::Url;

use crate::{model::ModelConfig, Error, Result};

use super::ControlService;

/// 服务商密钥页只需要地址、计数和不含密钥值的按需读取句柄。
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct ProviderKeyGroup {
    pub id: String,
    pub label: String,
    pub address: String,
    pub model_count: usize,
    pub credentials: Vec<ProviderKeyReference>,
}

/// `id` 是同一密钥任意一条模型记录的哈希，只用于用户点击时读取密钥。
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct ProviderKeyReference {
    pub id: String,
    pub usage_count: usize,
}

struct GroupBuilder {
    id: String,
    label: String,
    address: String,
    model_count: usize,
    credentials: Vec<CredentialBuilder>,
}

struct CredentialBuilder {
    id: String,
    api_key: String,
    usage_count: usize,
}

impl ControlService {
    pub async fn provider_key_groups(&self) -> Result<Vec<ProviderKeyGroup>> {
        Ok(group_provider_keys(self.store.models().await?))
    }

    /// 按需取回单条密钥；密钥值不会进入分组元数据或普通模型 DTO。
    pub async fn provider_api_key(&self, key_id: &str) -> Result<String> {
        let model = self.store.require_model(key_id).await?;
        if model.api_key.trim().is_empty() {
            return Err(Error::Config(
                "API Key is not configured for this provider entry".into(),
            ));
        }
        Ok(model.api_key)
    }
}

fn group_provider_keys(models: Vec<ModelConfig>) -> Vec<ProviderKeyGroup> {
    let mut group_indexes = HashMap::<String, usize>::new();
    let mut groups = Vec::<GroupBuilder>::new();

    for model in models {
        let address = normalize_address(&model.base_url);
        let group_index = match group_indexes.get(&address) {
            Some(index) => *index,
            None => {
                let index = groups.len();
                let label = provider_label(model.group_name.as_deref(), &address);
                groups.push(GroupBuilder {
                    id: address.clone(),
                    label,
                    address: address.clone(),
                    model_count: 0,
                    credentials: Vec::new(),
                });
                group_indexes.insert(address.clone(), index);
                index
            }
        };

        let group = &mut groups[group_index];
        group.model_count += 1;
        if model.api_key.trim().is_empty() {
            continue;
        }

        if let Some(existing) = group
            .credentials
            .iter_mut()
            .find(|credential| credential.api_key == model.api_key)
        {
            existing.usage_count += 1;
        } else {
            group.credentials.push(CredentialBuilder {
                id: model.model_hash,
                api_key: model.api_key,
                usage_count: 1,
            });
        }
    }

    groups
        .into_iter()
        .map(|group| ProviderKeyGroup {
            id: group.id,
            label: group.label,
            address: group.address,
            model_count: group.model_count,
            credentials: group
                .credentials
                .into_iter()
                .map(|credential| ProviderKeyReference {
                    id: credential.id,
                    usage_count: credential.usage_count,
                })
                .collect(),
        })
        .collect()
}

fn normalize_address(address: &str) -> String {
    address.trim().trim_end_matches('/').to_owned()
}

fn provider_label(group_name: Option<&str>, address: &str) -> String {
    group_name
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
        .or_else(|| {
            Url::parse(address)
                .ok()
                .and_then(|url| url.host_str().map(str::to_owned))
        })
        .unwrap_or_else(|| address.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{ModelFamily, ModelType, OPENAI_RESPONSES_ENDPOINT};

    fn model(hash: &str, address: &str, group: Option<&str>, api_key: &str) -> ModelConfig {
        ModelConfig {
            model_hash: hash.into(),
            sort_order: 0,
            display_name: format!("Hidden model {hash}"),
            group_name: group.map(str::to_owned),
            model_type: ModelType::OpenAi,
            model_family: ModelFamily::default(),
            base_url: address.into(),
            use_full_url: false,
            api_key: api_key.into(),
            tooltip_data: String::new(),
            model_id: format!("hidden-id-{hash}"),
            reasoning_effort: None,
            openai_endpoint: OPENAI_RESPONSES_ENDPOINT.into(),
            openai_extra_params_enabled: false,
            openai_extra_params: serde_json::json!({}),
            custom_headers_enabled: false,
            custom_headers: serde_json::json!({}),
            anthropic_extra_params_enabled: false,
            anthropic_extra_params: serde_json::json!({}),
            context_window_tokens: None,
            max_completion_tokens: None,
            anthropic_max_tokens: None,
            anthropic_thinking_effort: None,
            thinking_budget_tokens: None,
            supports_images: true,
            created_at_ms: 0,
            updated_at_ms: 0,
        }
    }

    #[test]
    fn same_address_groups_models_and_deduplicates_equal_keys_without_returning_secrets() {
        let groups = group_provider_keys(vec![
            model(
                "hash-a",
                "https://api.example.com/v1/",
                Some("Sample provider"),
                "secret-one",
            ),
            model(
                "hash-b",
                "https://api.example.com/v1",
                Some("Other label"),
                "secret-one",
            ),
            model("hash-c", "https://api.example.com/v1", None, "secret-two"),
            model("hash-d", "https://other.example/v1", None, ""),
        ]);

        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].label, "Sample provider");
        assert_eq!(groups[0].address, "https://api.example.com/v1");
        assert_eq!(groups[0].model_count, 3);
        assert_eq!(groups[0].credentials.len(), 2);
        assert_eq!(groups[0].credentials[0].id, "hash-a");
        assert_eq!(groups[0].credentials[0].usage_count, 2);
        assert_eq!(groups[0].credentials[1].id, "hash-c");
        assert_eq!(groups[0].credentials[1].usage_count, 1);
        assert_eq!(groups[1].model_count, 1);
        assert!(groups[1].credentials.is_empty());

        let serialized = serde_json::to_string(&groups).unwrap();
        assert!(!serialized.contains("secret-one"));
        assert!(!serialized.contains("secret-two"));
        assert!(!serialized.contains("display_name"));
        assert!(!serialized.contains("model_id"));
    }
}
