import { useCallback, useEffect, useRef, useState } from "react";

type RecordData = Record<string, any>;
type Read = (path: string) => Promise<any>;

export const currentProjectKey = "industry.pixel.project";

const modelRevisionKey = "industry.studio.modelRevision";

export function useModelRevision() {
  const [modelRevision, setModelRevision] = useState(() => localStorage.getItem(modelRevisionKey));
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === modelRevisionKey) setModelRevision(event.newValue);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function notifyModelSaved() {
    const revision = crypto.randomUUID();
    setModelRevision(revision);
    localStorage.setItem(modelRevisionKey, revision);
  }
  return { modelRevision, notifyModelSaved };
}

export function useStudioData(read: Read, route: string, modelRevision: string | null) {
  const [caps, setCaps] = useState<RecordData | null>(null);
  const [sources, setSources] = useState<RecordData[]>([]);
  const [projects, setProjects] = useState<RecordData[]>([]);
  const [error, setError] = useState("");
  const catalogRevision = useRef(0);
  const projectRevision = useRef(0);

  const refreshProjects = useCallback(async () => {
    const revision = ++projectRevision.current;
    const records = await read("/projects");
    if (revision === projectRevision.current) setProjects(records);
  }, [read]);

  const refresh = useCallback(async () => {
    const revision = ++catalogRevision.current;
    try {
      const [nextCaps, nextSources] = await Promise.all([
        read("/capabilities"), read("/sources"), refreshProjects(),
      ]);
      if (revision !== catalogRevision.current) return;
      setCaps(nextCaps);
      setSources(nextSources);
      setError("");
    } catch {
      if (revision === catalogRevision.current)
        setError("暂时无法读取本地服务，请确认行研服务已启动后重试。");
    }
  }, [read, refreshProjects]);

  useEffect(() => { void refresh(); }, [route, refresh, modelRevision]);
  useEffect(() => {
    const wake = () => { if (!document.hidden) void refresh(); };
    let polling = false;
    const timer = window.setInterval(() => {
      if (document.hidden || polling) return;
      polling = true;
      void refreshProjects().catch(() => {}).finally(() => { polling = false; });
    }, 4000);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
    };
  }, [refresh, refreshProjects]);

  return { caps, sources, projects, error, refresh };
}
