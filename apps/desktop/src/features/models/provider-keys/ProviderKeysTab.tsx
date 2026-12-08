import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ProviderKeyGroup } from "../../../shared/api";
import { Card } from "../../../shared/ui/Card";
import { EmptyState } from "../../../shared/ui/EmptyState";
import { Icon } from "../../../shared/ui/Icon";
import controls from "../../../shared/ui/Controls.module.scss";
import { useMessage } from "../../../shared/ui/message";
import { chevronRightIcon, copyIcon, eyeIcon, eyeOffIcon, providerIcon, refreshIcon } from "../../../shared/ui/icons";
import styles from "./ProviderKeysTab.module.scss";

type RevealedKey = { id: string; value: string };

export function ProviderKeysTab() {
  const message = useMessage();
  const [groups, setGroups] = useState<ProviderKeyGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [openProviderId, setOpenProviderId] = useState<string | null>(null);
  const [revealedKey, setRevealedKey] = useState<RevealedKey | null>(null);
  const [requestingKeyId, setRequestingKeyId] = useState<string | null>(null);
  const [secondsRemaining, setSecondsRemaining] = useState(60);
  const loadController = useRef<AbortController | null>(null);
  const revealController = useRef<AbortController | null>(null);
  const revealGeneration = useRef(0);
  const expiryTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const refreshGroups = useCallback(async () => {
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    setLoading(true);
    setLoadError(null);
    try {
      setGroups(await api.providerKeyGroups(controller.signal));
    } catch (cause) {
      if (!controller.signal.aborted) setLoadError(errorText(cause));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshGroups();
    return () => {
      loadController.current?.abort();
      revealGeneration.current += 1;
      revealController.current?.abort();
      if (expiryTimer.current !== null) window.clearInterval(expiryTimer.current);
    };
  }, [refreshGroups]);

  const clearReveal = () => {
    revealGeneration.current += 1;
    revealController.current?.abort();
    revealController.current = null;
    if (expiryTimer.current !== null) window.clearInterval(expiryTimer.current);
    expiryTimer.current = null;
    setRevealedKey(null);
    setRequestingKeyId(null);
    setRevealError(null);
    setSecondsRemaining(60);
  };

  const showKey = async (id: string) => {
    clearReveal();
    const generation = revealGeneration.current;
    const controller = new AbortController();
    revealController.current = controller;
    setRequestingKeyId(id);
    try {
      const value = await api.revealProviderKey(id, controller.signal);
      if (generation !== revealGeneration.current) return;
      setRevealedKey({ id, value });
      const expiresAt = Date.now() + 60_000;
      setSecondsRemaining(60);
      expiryTimer.current = window.setInterval(() => {
        if (generation !== revealGeneration.current) return;
        const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
        setSecondsRemaining(remaining);
        if (remaining === 0) clearReveal();
      }, 1000);
    } catch (cause) {
      if (!controller.signal.aborted && generation === revealGeneration.current) {
        setRevealError(errorText(cause));
      }
    } finally {
      if (generation === revealGeneration.current) {
        setRequestingKeyId(null);
        revealController.current = null;
      }
    }
  };

  const copyRevealedKey = async (value: string) => {
    if (!value) return;
    try {
      await api.copyCursorText(value);
      message(t("已复制"));
    } catch (cause) {
      message.error(cause);
    }
  };

  const toggleProvider = (group: ProviderKeyGroup) => {
    if (openProviderId === group.id) {
      if (group.credentials.some((credential) => (
        credential.id === revealedKey?.id || credential.id === requestingKeyId
      ))) {
        clearReveal();
      }
      setOpenProviderId(null);
      return;
    }
    clearReveal();
    setOpenProviderId(group.id);
  };

  if (loading) return <div className={styles.state}>{t("正在读取服务商信息…")}</div>;
  if (loadError) return <EmptyState
    icon={providerIcon}
    title={t("读取服务商信息失败")}
    description={loadError}
    actions={<button type="button" className={controls.secondary} onClick={() => void refreshGroups()}>{t("重试")}</button>}
  />;
  if (groups.length === 0) return <EmptyState
    icon={providerIcon}
    title={t("还没有供应商配置")}
    description={t("在模型库添加配置后，这里会显示服务商地址和 API Key。")}
  />;

  return <div className={styles.root}>
    <p className={styles.hint}>{t("按服务商查看地址和 API Key；不展开模型列表。密钥默认隐藏，显示后 60 秒自动隐藏，同一时间只显示一把。")}</p>
    {revealError && <p className={styles.error} role="alert">{t("读取 API Key 失败：{error}", { error: revealError })}</p>}
    <div className={styles.providers}>
      {groups.map((group, index) => {
        const isOpen = openProviderId === group.id;
        const detailsId = `provider-key-details-${index}`;
        return <Card className={styles.providerCard} key={group.id}>
          <div className={styles.providerHeader}>
            <button
              type="button"
              className={styles.providerToggle}
              aria-expanded={isOpen}
              aria-controls={detailsId}
              onClick={() => toggleProvider(group)}
            >
              <span className={styles.chevron} data-open={isOpen}>
                <Icon icon={chevronRightIcon} size="1em" />
              </span>
              <span className={styles.providerName} title={group.label}>{group.label}</span>
              <span className={styles.keyCountBadge}>
                {t("{count} 把不同密钥", { count: group.credentials.length })}
              </span>
              <span className={styles.count}>
                {t("{count} 个模型", { count: group.model_count })}
              </span>
            </button>
          </div>
          {isOpen && <div id={detailsId} className={styles.details}>
            <div className={styles.field}>
              <label className={styles.label}>{t("服务商地址")}</label>
              <div className={styles.valueField}>
                <span className={styles.address} title={group.address}>{group.address}</span>
              </div>
              {group.address_redacted && <span className={styles.addressNotice}>{t("出于安全考虑，部分地址信息已隐藏")}</span>}
            </div>
            <div className={styles.field}>
              <div className={styles.fieldHeading}>
                <label className={styles.label}>API Key</label>
                {group.credentials.length > 1 && <span className={styles.keyCount}>
                  {t("{count} 把不同密钥", { count: group.credentials.length })}
                </span>}
              </div>
              {group.credentials.length === 0
                ? <div className={styles.valueField}><span className={styles.unconfigured}>{t("未配置")}</span></div>
                : <div className={styles.credentials}>
                  {group.credentials.map((credential, credentialIndex) => {
                    const isRevealed = revealedKey?.id === credential.id;
                    const isRequesting = requestingKeyId === credential.id;
                    return <div className={styles.field} key={credential.id}>
                      {group.credentials.length > 1 && <span className={styles.keyLabel}>
                        {t("密钥 {index}", { index: credentialIndex + 1 })}
                      </span>}
                      <div className={styles.valueField}>
                        <code className={styles.secret}>
                          {isRevealed ? revealedKey?.value : "••••••••••••••••"}
                        </code>
                        {isRevealed && <button
                          type="button"
                          className={controls.iconButton}
                          aria-label={t("复制")}
                          title={t("复制")}
                          onClick={() => void copyRevealedKey(revealedKey?.value ?? "")}
                        >
                          <Icon icon={copyIcon} size="1em" />
                        </button>}
                        <button
                          type="button"
                          className={controls.iconButton}
                          aria-label={isRevealed ? t("隐藏 API Key") : t("查看 API Key")}
                          title={isRevealed ? t("隐藏 API Key") : t("查看 API Key")}
                          disabled={isRequesting}
                          onClick={() => isRevealed ? clearReveal() : void showKey(credential.id)}
                        >
                          <Icon
                            className={isRequesting ? controls.spin : undefined}
                            icon={isRequesting ? refreshIcon : isRevealed ? eyeOffIcon : eyeIcon}
                            size="1em"
                          />
                        </button>
                      </div>
                      {isRevealed && <span className={styles.timer}>
                        {t("将在 {seconds} 秒后自动隐藏", { seconds: secondsRemaining })}
                      </span>}
                    </div>;
                  })}
                </div>}
            </div>
          </div>}
        </Card>;
      })}
    </div>
  </div>;
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
