import React, { useEffect, useState, type ComponentType } from "react";

type Settings = { base_url: string; model: string; key_configured: boolean; enabled: boolean };

export function ModelSettingsForm({ api, Btn, ErrorNote, onSaved }: {
  api: (url: string, body?: unknown, timeoutMs?: number) => Promise<any>;
  Btn: ComponentType<any>;
  ErrorNote: ComponentType<{ error: string }>;
  onSaved: () => void;
}) {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [form, setForm] = useState({ base_url: "", model: "", api_key: "", enabled: false });
  const [busy, setBusy] = useState<"loading" | "save" | "test" | null>("loading");
  const [error, setError] = useState("");
  const [result, setResult] = useState("");

  useEffect(() => {
    let active = true;
    api("/model-settings").then((settings: Settings) => {
      if (!active) return;
      setSaved(settings);
      setForm({ base_url: settings.base_url, model: settings.model, enabled: settings.enabled, api_key: "" });
    }).catch(err => { if (active) setError(err.message); })
      .finally(() => { if (active) setBusy(null); });
    return () => { active = false; };
  }, []);

  const savedKey = saved?.key_configured && saved.base_url.replace(/\/+$/, "") === form.base_url.trim().replace(/\/+$/, "");
  const hasKey = !!(savedKey || form.api_key.trim());
  const valid = !!(form.base_url.trim() && form.model.trim());
  function update(change: Partial<typeof form>) {
    setForm(previous => ({ ...previous, ...change }));
    setResult("");
    setError("");
  }

  async function submit(action: "save" | "test") {
    if (busy || !saved) return;
    setBusy(action);
    setError("");
    setResult("");
    try {
      const response = await api(action === "test" ? "/model-settings/test" : "/model-settings", form, 25000);
      if (action === "test") {
        setResult(`连接成功 · ${response.model}`);
      } else {
        onSaved();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return <>
    <ErrorNote error={error} />
    {busy === "loading" && <p role="status">正在读取模型配置…</p>}
    {saved && <form onSubmit={event => { event.preventDefault(); void submit("save"); }}>
      <label>API 地址<input type="url" value={form.base_url} maxLength={300} required disabled={!!busy}
        onChange={event => update({ base_url: event.target.value })} placeholder="https://api.deepseek.com" /></label>
      <label>模型 ID<input value={form.model} maxLength={150} required disabled={!!busy}
        onChange={event => update({ model: event.target.value })} placeholder="deepseek-flash" /></label>
      <label>API 密钥<input type="password" autoComplete="off" value={form.api_key} maxLength={512}
        spellCheck={false} disabled={!!busy} onChange={event => update({ api_key: event.target.value })}
        placeholder={savedKey ? "已保存，留空沿用" : "输入该服务的 API 密钥"} /></label>
      <label className="model-settings-toggle"><input type="checkbox" checked={form.enabled}
        disabled={!!busy} onChange={event => update({ enabled: event.target.checked })} />启用在线模型</label>
      {result && <p role="status">{result}</p>}
      <div className="modal-actions">
        <Btn type="button" disabled={!!busy || !valid || !hasKey} onClick={() => void submit("test")}>
          {busy === "test" ? "连接测试中…" : "测试连接"}
        </Btn>
        <Btn type="submit" primary disabled={!!busy || !valid || form.enabled && !hasKey}>
          {busy === "save" ? "保存中…" : "保存"}
        </Btn>
      </div>
      <small>密钥保存在本机。测试连接会发送一条简短请求，可能产生费用。</small>
    </form>}
  </>;
}
