import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Sparkles,
  X,
  Plus,
  Trash2,
  History,
  Paperclip,
  Send,
  ArrowUpRight,
  BookOpen,
  RefreshCw,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Radio,
  Square,
  Volume2,
  ArrowLeft,
  AudioLines,
  Captions,
  Keyboard,
  Settings,
} from "lucide-react";
import { marked } from "marked";
import { createPortal } from "react-dom";
import DOMPurify from "dompurify";
import { type D, go, statuses } from "./domain";
import { Btn, Modal, ErrorNote } from "./shared";
import { useAssistantVoice } from "./AssistantVoice";
import { campusRoleStarters } from "./campusRegistry";
import { campusAsset } from "./campusAssets";
import { ResearchOffice, officeReportAvailable, officeRoleName, officeRoles, useOfficeProjectState, type OfficeRole } from "./ResearchOffice";

const read = (key: string) => {
  try {
    return localStorage.getItem("industry.chat." + key) || "";
  } catch {
    return "";
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem("industry.chat." + key, value);
  } catch {}
};
async function request(path: string, method = "GET", body?: D) {
  const response = await fetch("/api/assistant" + path, {
    method,
    ...(body
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      typeof data.detail === "string"
        ? data.detail
        : "请求未完成，请检查输入或重新读取状态。",
    );
  return data;
}
const Context = createContext<any>(null);
const useChat = () => useContext(Context);
function Portal({ children }: { children: React.ReactNode }) {
  return typeof document === "undefined"
    ? children
    : createPortal(children, document.body);
}
export function AssistantProvider({
  children,
  projects,
  page,
  currentId,
  modelRevision,
}: any) {
  const [session, setSession] = useState<D | null>(null),
    [sessions, setSessions] = useState<D[]>([]),
    [id, setId] = useState(() => read("current")),
    [draft, setDraft] = useState(() => read("draft")),
    [open, setOpen] = useState(false),
    [caps, setCaps] = useState<D | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [web, setWeb] = useState(false),
    [consent, setConsent] = useState(false);
  const selected = useRef(id),
    serial = useRef(0),
    creation = useRef<Promise<D> | null>(null),
    submitting = useRef(false);
  selected.current = id;
  const active = open || page === "assistant";
  useEffect(() => {
    write("draft", draft);
  }, [draft]);
  async function load(sid = selected.current) {
    const token = ++serial.current;
    try {
      const [c, list, value] = await Promise.all([
        request("/capabilities"),
        request("/sessions"),
        sid ? request("/sessions/" + sid) : Promise.resolve(null),
      ]);
      if (token !== serial.current) return;
      setCaps(c);
      setSessions(list.items);
      setSession(value);
      setError("");
      const pending = read("pending");
      if (pending && value) {
        const saved = JSON.parse(pending);
        if (
          saved.sid === sid &&
          value.messages.some(
            (m: D) => m.metadata?.request_id === saved.request_id,
          )
        ) {
          write("pending", "");
          setDraft("");
          setWeb(false);
        }
      }
    } catch {
      if (token === serial.current)
        setError("暂时无法读取对话。重新连接只读取状态，不会自动重发问题。");
    }
  }
  useEffect(() => {
    if (active) void load();
  }, [active, id, modelRevision]);
  useEffect(() => {
    if (!active || !session?.busy) return;
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (stopped) return;
      await load();
      if (!stopped) timer = setTimeout(poll, 2200);
    };
    timer = setTimeout(poll, 1500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active, session?.busy, id]);
  async function create(reset = true) {
    if (creation.current) return creation.current;
    creation.current = request("/sessions", "POST").then((value) => {
      setSession(value);
      setId(value.id);
      selected.current = value.id;
      write("current", value.id);
      if (reset) {
        setDraft("");
        setWeb(false);
      }
      setConsent(false);
      setError("");
      return value;
    });
    try {
      return await creation.current;
    } finally {
      creation.current = null;
    }
  }
  async function choose(sid: string) {
    if (busy || session?.busy) return;
    setSession(null);
    setId(sid);
    selected.current = sid;
    write("current", sid);
    setDraft("");
    setWeb(false);
    setConsent(false);
    await load(sid);
  }
  async function attach(ids: string[]) {
    if (busy || session?.busy) return;
    const s = session || (await create(false));
    const value = await request("/sessions/" + s.id + "/reports", "POST", {
      project_ids: ids,
      revision: s.updated_at,
    });
    setSession(value);
    await load(s.id);
  }
  async function send(text = draft, office?: {role?: OfficeRole; reportId?: string; reportIds?: string[]}) {
    const question = text.trim();
    if (question.length < 2 || submitting.current || busy || session?.busy ||
        (session?.pending?.status === "uncertain" && !consent)) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    let sid = id;
    try {
      const s = session || (await create(false));
      sid = s.id;
      let saved: D | null = null;
      try {
        saved = JSON.parse(read("pending") || "null");
      } catch {}
      const requestId =
        saved?.sid === sid && saved.question === question && !consent &&
          saved.role === office?.role && saved.reportId === office?.reportId &&
          JSON.stringify(saved.reportIds) === JSON.stringify(office?.reportIds)
          ? saved.request_id
          : crypto.randomUUID();
      const body = {
        question,
        revision: s.updated_at,
        request_id: requestId,
        web,
        allow_uncertain: consent,
        ...(office?.role && {research_role: office.role}),
        ...(office?.reportId && {report_id: office.reportId}),
        ...(office?.reportIds && {report_ids: office.reportIds}),
      };
      write(
        "pending",
        JSON.stringify({ sid, question, request_id: requestId, role: office?.role, reportId: office?.reportId, reportIds: office?.reportIds }),
      );
      const value = await request(
        "/sessions/" + sid + "/messages",
        "POST",
        body,
      );
      setSession(value);
      setConsent(false);
      await load(sid);
      return requestId;
    } catch (e) {
      setDraft(question);
      setError((e as Error).message || "发送状态尚未确认，请重新读取后查看。");
      if (sid) {
        try {
          const value = await request("/sessions/" + sid);
          setSession(value);
        } catch {}
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  async function remove() {
    if (!session || busy || session.busy) return;
    await request("/sessions/" + session.id, "DELETE");
    write("current", "");
    setId("");
    selected.current = "";
    setSession(null);
    setDraft("");
    await load("");
  }
  return (
    <Context.Provider
      value={{
        session,
        sessions,
        projects,
        currentId,
        caps,
        id,
        draft,
        setDraft,
        open,
        setOpen,
        error,
        busy,
        web,
        setWeb,
        consent,
        setConsent,
        load,
        create,
        choose,
        attach,
        send,
        remove,
      }}
    >
      {children}
    </Context.Provider>
  );
}

export function SafeChatText({ text }: { text: string }) {
  if (typeof window === "undefined" || !DOMPurify.sanitize)
    return <p className="industry-chat-plain">{text}</p>;
  const html = DOMPurify.sanitize(marked.parse(text, { async: false }), {
    ALLOWED_TAGS: [
      "p",
      "br",
      "strong",
      "em",
      "ul",
      "ol",
      "li",
      "blockquote",
      "code",
      "pre",
      "h3",
      "h4",
      "table",
      "thead",
      "tbody",
      "tr",
      "td",
      "th",
    ],
    ALLOWED_ATTR: [],
  });
  return (
    <div
      className="industry-chat-markdown"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
export function ChatMessages({ session, busy, onSource, voice, emptyHint }: any) {
  return (
    <>
      {(session?.messages || []).map((m: D) => (
        <article className={"industry-chat-message " + m.role +
          (voice?.messageId === m.id && voice.state === "speaking" ? " is-being-spoken" : "")} key={m.id}>
          <small>{m.role === "user" ? "你" : officeRoleName(m.metadata?.research_role) || "研序 AI"}</small>
          <SafeChatText text={m.content} />
          {m.role === "assistant" && voice && (
            <button type="button" className="industry-voice-play"
              disabled={["opening", "recording", "recognizing"].includes(voice.state)}
              onClick={() => void voice.speak(m.id)}>
              <Volume2 size={14} />
              {voice.messageId === m.id && voice.state === "speaking" ? "停止播报" :
                voice.messageId === m.id && voice.state === "preparing" ? "取消播报" : "播报回复"}
            </button>
          )}
          {m.metadata?.link && (
            <small>指定链接：{m.metadata.link.status === "completed" ? "已读取正文" : "未读到可引用正文"}</small>
          )}
          {m.metadata?.search?.status &&
            m.metadata.search.status !== "not_requested" && (
              <small>
                本次联网：
                {m.metadata.search.status === "completed"
                  ? "已返回"
                  : m.metadata.search.status === "skipped_social"
                    ? "日常交流，未搜索网页"
                    : "未取得完整检索结果"}
              </small>
            )}
          {m.metadata?.citations?.length > 0 && (
            <div className="industry-chat-citations">
              {m.metadata.citations.map((c: D) => (
                <button key={c.id} onClick={() => onSource(c)}>
                  <span>
                    [{c.id}] {c.kind}
                  </span>
                  <strong>{c.title}</strong>
                  <small>
                    {[c.industry, c.region, c.source_period || c.period]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </button>
              ))}
            </div>
          )}
        </article>
      ))}
      {session?.pending && (
        <article className="industry-chat-message user">
          <small>你 · {session.busy ? "本轮问题" : "上次未确认的问题"}</small>
          <p>{session.pending.question}</p>
        </article>
      )}
      {session?.busy && (
        <article className="industry-chat-message assistant" role="status">
          <small>{officeRoleName(session.pending?.research_role) || "研序 AI"} · 正在回答</small>
          <p className="shimmer">正在检索所选资料并组织回答…</p>
          <p>关闭窗口或刷新后可继续查看，本次问题不会自动重发。</p>
        </article>
      )}
      {!session?.messages?.length && !busy && emptyHint !== "" && (
        <div className="industry-chat-empty">
          {emptyHint ? <p>{emptyHint}</p> : <>
          <Sparkles size={27} />
          <h3>围绕行业与报告，继续问下去</h3>
          <p>
            可以解释概念、解读报告或比较多份资料。选择报告后，回答会附上引用入口。
          </p></>}
        </div>
      )}
    </>
  );
}
function ReportPicker({ onClose, initialIds, onApplied, inline = false }: {
  onClose: () => void; initialIds?: string[]; onApplied?: () => void; inline?: boolean;
}) {
  const chat = useChat();
  const [ids, setIds] = useState<string[]>(initialIds || chat.session?.run_ids || []),
    [query, setQuery] = useState(""),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false);
  const eligible = chat.projects.filter(
    (p: D) =>
      p.status === "completed" && p.source_count !== 0 && p.chapter_count !== 0,
  );
  const body = <>
      <p className="muted">
        只检索本次选择的报告及其原文。部分报告保留可用内容，失败草稿不参与回答。
      </p>
      {inline && <div className="campus-chat-picker-tools">
        <input aria-label="搜索报告" placeholder="按行业、地区或期间搜索" value={query} onChange={event => setQuery(event.target.value)} />
        <Btn type="button" disabled={saving || !ids.length} onClick={() => setIds([])}>清空</Btn>
        <small>已选 {ids.length} 份</small>
      </div>}
      <div className="industry-chat-picker">
        {eligible.filter((p: D) => [p.brief.industry, p.brief.region, p.brief.period].join(" ").includes(query.trim())).map((p: D) => (
          <label key={p.id}>
            <input
              type="checkbox"
              checked={ids.includes(p.id)}
              onChange={() =>
                setIds(
                  ids.includes(p.id)
                    ? ids.filter((id) => id !== p.id)
                    : [...ids, p.id],
                )
              }
            />
            <span>
              <strong>{p.brief.industry}</strong>
              <small>
                {p.brief.region} · {p.brief.period} ·{" "}
                {p.outcome === "partial" ? "部分结果" : "结果已保存"} ·{" "}
                {new Date(p.updated_at).toLocaleString("zh-CN")}
              </small>
            </span>
          </label>
        ))}
        {!eligible.length && <p>暂时没有可关联的报告，可先进行概念问答。</p>}
      </div>
      <ErrorNote error={error} />
      <div className="modal-actions">
        <Btn onClick={onClose}>取消</Btn>
        <Btn
          primary
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            try {
              await chat.attach(ids);
              onApplied?.();
              onClose();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setSaving(false);
            }
          }}
        >
          保存选择 · {ids.length}份
        </Btn>
      </div>
  </>;
  return inline ? body : <Modal title="关联研究报告" onClose={onClose} dismissOnBackdrop>{body}</Modal>;
}
function Citation({ value, onClose }: any) {
  return (
    <Modal title="回答依据" onClose={onClose} dismissOnBackdrop>
      <span className="badge">{value.kind}</span>
      <h3>{value.title}</h3>
      <p>
        {[value.industry, value.region, value.source_period || value.period]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <blockquote className="industry-chat-excerpt">{value.content}</blockquote>
      <div className="modal-actions">
        {value.project_id && (
          <Btn
            onClick={() => {
              onClose();
              go("report/" + value.project_id);
            }}
          >
            打开所属报告
          </Btn>
        )}
        {value.url && /^https?:\/\//i.test(value.url) && (
          <a
            className="button btn"
            href={value.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            打开原始网页 <ArrowUpRight size={14} />
          </a>
        )}
      </div>
    </Modal>
  );
}
function SpeechCaption({ text, readProgress }: { text: string; readProgress: () => number }) {
  const [progress, setProgress] = useState(0);
  const read = useRef(readProgress);
  useEffect(() => { read.current = readProgress; }, [readProgress]);
  useEffect(() => {
    setProgress(read.current());
    const timer = window.setInterval(() => setProgress(read.current()), 150);
    return () => window.clearInterval(timer);
  }, []);
  const parts = text.match(/.{1,34}(?:[，。！？；]|$)|.{1,34}/gs) || [text];
  const index = Math.min(parts.length - 1, Math.floor(progress * parts.length));
  return <p className="industry-call-subtitle" aria-label="播报字幕">{parts[index]?.trim()}</p>;
}

export function AssistantPanel({ compact = false, digital = false, officeProjectId, officeRole, embedded = false, returnTo, onModelSettings }: {
  compact?: boolean; digital?: boolean; officeProjectId?: string; officeRole?: OfficeRole; embedded?: boolean; returnTo?: string;
  onModelSettings?: () => void;
}) {
  const chat = useChat(),
    [picker, setPicker] = useState(false),
    [useContextReport, setUseContextReport] = useState(true),
    [history, setHistory] = useState(false),
    [source, setSource] = useState<D | null>(null),
    [actionError, setActionError] = useState(""),
    [conversation, setConversation] = useState<"read" | "write" | null>(officeRole && !embedded ? "write" : null),
    [resident, setResident] = useState<OfficeRole | null>(officeRole || null),
    [captions, setCaptions] = useState(false),
    [call, setCall] = useState(false),
    [muted, setMuted] = useState(false),
    [replyTo, setReplyTo] = useState<string | null>(null);
  const stream = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const embeddedRole = embedded && returnTo ? officeRole : undefined;
  const roleStarter = embeddedRole
    ? officeProjectId ? officeRoles[embeddedRole].question : campusRoleStarters[embeddedRole]
    : undefined;
  useEffect(() => {
    if (!roleStarter) return;
    const draft = chat.draft.trim();
    if (!draft || Object.values(campusRoleStarters).includes(draft) ||
        Object.values(officeRoles).some(role => role.question === draft)) {
      chat.setDraft(roleStarter);
    }
  }, [embeddedRole, roleStarter]);
  const callEpoch = useRef(0);
  const blocked = chat.busy || chat.session?.busy;
  const activeProjectId = digital ? officeProjectId ||
    chat.projects.find((p: D) => ["queued", "running", "pausing"].includes(p.status))?.id : undefined;
  const { project: officeProject, error: officeError, retry: retryOffice } = useOfficeProjectState(activeProjectId);
  const pinnedReport = officeProjectId && !officeError && officeReportAvailable(officeProject) ? officeProjectId : undefined;
  const scopedOffice = !embedded && !!officeProjectId && !!officeRole;
  const officeScopeLoading = !!officeProjectId && (embedded
    ? useContextReport && !officeProject && !officeError
    : !officeProject || !!officeError || (scopedOffice && !pinnedReport));
  const reportIds = [...new Set<string>([
    ...(useContextReport && pinnedReport ? [pinnedReport] : []),
    ...(chat.session?.run_ids || []),
  ])];
  const officeMessages = (chat.session?.messages || []).filter((message: D) => {
    if (!scopedOffice) return true;
    const reports = message.metadata?.reports || [];
    return reports.length === 1 && reports[0].project_id === officeProjectId;
  });
  const voice = useAssistantVoice(chat.session?.id, chat.setDraft, digital);
  const recording = ["opening", "recording", "recognizing"].includes(voice.state);
  const canCall = !!chat.caps?.voice_available && !!chat.caps?.available;
  const offlinePreview = !!chat.caps?.voice_available && !chat.caps?.available;
  const uncertain = chat.session?.pending?.status === "uncertain";
  const reply = replyTo && chat.session?.messages.find((m: D) =>
    m.role === "assistant" && m.metadata?.request_id === replyTo);
  function hangUp() {
    callEpoch.current++;
    setCall(false);
    setReplyTo(null);
    setResident(officeRole || null);
    voice.stop();
  }
  function mute() {
    if (recording) voice.stop();
    setMuted(true);
  }
  async function sendQuestion(question?: string) {
    if (officeScopeLoading) return;
    const epoch = callEpoch.current;
    const id = await chat.send(question, embedded ? { role: officeRole, reportIds } :
      digital ? {role: resident || officeRole || "guide", reportId: pinnedReport} : undefined);
    if (call && epoch === callEpoch.current) {
      if (id) setReplyTo(id);
      else setMuted(true);
    }
  }
  useEffect(() => {
    if (!call || !canCall || blocked || officeScopeLoading) return;
    if (reply) {
      setReplyTo(null);
      void voice.speak(reply.id);
      return;
    }
    if (uncertain || (replyTo && !chat.session?.busy)) {
      setReplyTo(null);
      setMuted(true);
      return;
    }
    if (!muted && !picker && !history && !source && conversation !== "write" &&
        !voice.error && voice.state === "idle") {
      void voice.record(text => void sendQuestion(text));
    }
  }, [call, canCall, blocked, reply, replyTo, uncertain, muted, picker, history, source, conversation, voice.error, voice.state, officeScopeLoading]);
  useEffect(() => {
    stream.current?.scrollTo({ top: stream.current.scrollHeight });
  }, [chat.session?.messages?.length, chat.session?.busy, conversation, source, history, picker]);
  useEffect(() => {
    if (digital) return;
    setConversation(null);
    if (call) hangUp();
  }, [digital]);
  const current = chat.projects.find(
    (p: D) =>
      p.id === chat.currentId &&
      p.status === "completed" &&
      p.source_count !== 0 &&
      p.chapter_count !== 0,
  );
  const act = async (fn: () => Promise<any>) => {
    setActionError("");
    try {
      await fn();
    } catch (e) {
      setActionError((e as Error).message);
    }
  };
  const messageStream = (
    <div className="industry-chat-stream" ref={stream}>
      <ChatMessages session={scopedOffice && chat.session ? { ...chat.session, messages: officeMessages } : chat.session}
        busy={chat.busy} onSource={setSource}
        emptyHint={embeddedRole ? "" : returnTo &&
          (reportIds.length ? "可以追问结论、数字或出处。" : "可以问行业问题，也可以关联报告。")}
        voice={chat.caps?.voice_available ? voice : undefined} />
    </div>
  );
  const composer = (
<form
        className="industry-chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          if (!chat.caps?.available || recording) return;
          void sendQuestion();
        }}
      >
        {voice.error && <ErrorNote error={voice.error} />}
        {recording && <small role="status">{voice.state === "recognizing" ? "正在转写录音…" : voice.state === "opening" ? "正在打开麦克风…" : "正在录音，最长一分钟。"}</small>}
        {chat.session?.pending?.status === "uncertain" && (
          <label className="industry-chat-uncertain">
            <input
              type="checkbox"
              checked={chat.consent}
              onChange={(e) => chat.setConsent(e.target.checked)}
            />
            上次请求结果未确认。我已查看历史，确认重新发送可能再次计费。
          </label>
        )}
        <textarea
          ref={input}
          data-call-composer=""
          aria-label="向AI助手提问"
          placeholder="输入问题，也可以直接粘贴公开网页链接"
          maxLength={2000}
          rows={3}
          value={chat.draft}
          disabled={blocked || (recording && !call)}
          onFocus={() => { if (call) mute(); }}
          onChange={(e) => chat.setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <footer>
          {canCall && !call && (
            <Btn type="button" aria-label={voice.state === "recording" ? "结束录音并转写" : "录音提问"}
              title="录音转写由 DeepSeek 处理"
              disabled={blocked || voice.state === "opening" || voice.state === "recognizing"}
              onClick={() => void voice.record()}>
              <Mic size={15} />{voice.state === "recording" ? "结束录音" : "录音"}
            </Btn>
          )}
          <label title="仅为本轮问题查找公开网页，适合查询最新数据、政策或报告外资料。">
            <input
              type="checkbox"
              checked={chat.web}
              disabled={blocked || !chat.caps?.web_available}
              onChange={(e) => chat.setWeb(e.target.checked)}
            />
            本次联网
          </label>
          {!(embedded && returnTo) && <small>
            {chat.web ? "查询公开网页，问候等日常用语直接回复" :
              pinnedReport ? "依据随身报告和原文" :
              chat.session?.run_ids.length ? "优先依据所选报告和原文" : "可先解释概念，也可关联报告"}
          </small>}
          <Btn
            primary
            type="submit"
            disabled={
              blocked ||
              recording ||
              officeScopeLoading ||
              !chat.caps?.available ||
              chat.draft.trim().length < 2 ||
              (chat.session?.pending?.status === "uncertain" && !chat.consent)
            }
          >
            <Send size={14} />
            {blocked ? "回答中" : "发送"}
          </Btn>
        </footer>
        {!chat.caps?.available && (
          <small>{offlinePreview ? "离线试听中，暂时无法发送问题。" : "AI助手暂不可用，可先管理对话和关联报告。"}</small>
        )}
      </form>
  );
  const historyList = <div className="industry-chat-history">
    {chat.sessions.map((s: D) => (
      <button key={s.id} onClick={() => {
        hangUp();
        setUseContextReport(true);
        void chat.choose(s.id);
        setHistory(false);
      }}>
        <MessageSquare size={16} />
        <span>{s.title}<small>{s.message_count}条消息 · {new Date(s.updated_at).toLocaleString("zh-CN")}</small></span>
      </button>
    ))}
    {!chat.sessions.length && <p>暂无历史对话，发送问题后会保存。</p>}
  </div>;
  const dialogs = (<>
      {picker && (
        <Portal>
          <ReportPicker onClose={() => setPicker(false)} />
        </Portal>
      )}
      {history && (
        <Portal>
          <Modal title="对话历史" onClose={() => setHistory(false)} dismissOnBackdrop>
            {historyList}
          </Modal>
        </Portal>
      )}
      {source && (
        <Portal>
          <Citation value={source} onClose={() => setSource(null)} />
        </Portal>
      )}
  </>);
  if (digital) {
    const messages: D[] = officeMessages;
    const spoken = messages.find(m => m.id === voice.messageId && m.role === "assistant");
    const latest = [...messages].reverse().find(m => m.role === "assistant");
    const canPreviewReply = offlinePreview && latest;
    const isPlaying = ["speaking", "preparing"].includes(voice.state);
    const status = voice.error || (voice.state === "speaking" ? "正在说话" :
      voice.state === "preparing" ? "正在准备播报" :
      blocked || replyTo ? "正在回答" :
      voice.state === "recognizing" ? "正在转写" :
      voice.state === "recording" ? "正在听，说完稍停即可" :
      voice.state === "opening" ? "正在连接麦克风" :
      call ? (muted || conversation === "write" ? "麦克风已关闭" : "等待继续") :
      resident ? "正在与你对话" : canCall ? "点击角色提问" : offlinePreview ? "离线试听" :
      chat.caps?.available ? "语音通话未启用，可文字提问" :
      chat.caps || chat.error ? "AI 助手暂不可用" : "正在连接助手");
    const subtitle = captions && voice.state === "speaking" && spoken
      ? String(spoken.content).replace(/\[(?:S|W)\d+\]/g, "").replace(/[*#`]/g, "").trim()
      : "";
    const startCall = (role: OfficeRole) => {
      voice.stop();
      setResident(role);
      setMuted(false);
      setCall(true);
      setConversation(null);
    };
    const chooseResident = (role: OfficeRole) => {
      if (call && resident !== role) hangUp();
      setResident(role);
      setConversation("write");
    };
    const closeConversation = () => {
      setConversation(null);
      if (!call) setResident(null);
    };
    const selectedRole = resident ? officeRoles[resident] : null;
    const roleInDesk = selectedRole || officeRoles.guide;
    if (embedded && returnTo) return (
      <section className="campus-chat" aria-label="聊一聊">
        <header className="campus-chat-header">
          <div><h1>{picker ? "关联报告" : history ? "对话历史" : "聊一聊"}</h1>
            {!picker && !history && !embeddedRole && <small>行研助手</small>}</div>
          <nav aria-label="对话工具">
            {picker || history ? <Btn type="button" onClick={() => { setPicker(false); setHistory(false); }}>返回对话</Btn> : <>
              <Btn type="button" title="新建对话" aria-label="新建对话" disabled={blocked}
                onClick={() => { hangUp(); setUseContextReport(true); void act(() => chat.create()); }}><Plus size={19} /></Btn>
              <Btn type="button" title="历史对话" aria-label="历史对话" disabled={blocked}
                onClick={() => { if (call) mute(); setHistory(true); }}><History size={18} /></Btn>
              {onModelSettings && <Btn type="button" title="模型设置" aria-label="模型设置"
                onClick={() => { hangUp(); onModelSettings(); }}><Settings size={18} /></Btn>}
            </>}
            <a href={"#/" + returnTo} title="返回场景" aria-label="返回场景" onClick={hangUp}><X size={22} /></a>
          </nav>
        </header>
        {picker ? <div className="campus-chat-subview">
          <ReportPicker inline initialIds={reportIds} onApplied={() => setUseContextReport(false)} onClose={() => setPicker(false)} />
        </div> : history ? <div className="campus-chat-subview">
          {historyList}
          <Btn type="button" disabled={blocked || !chat.session}
            onClick={() => { hangUp(); void act(() => chat.remove()); }}><Trash2 size={16} />删除当前对话</Btn>
        </div> : <>
          {embeddedRole && <div className="campus-chat-role-intro">
            <span className="campus-chat-portrait" aria-hidden="true"
              style={{ backgroundImage: `url("${campusAsset(`campus/${embeddedRole}.png`)}")` }} />
            <div><strong>{officeRoles[embeddedRole].name}</strong>
              <p>主要聊{officeRoles[embeddedRole].focus}。</p></div>
          </div>}
          <div className="campus-chat-reports">
            <Btn type="button" disabled={blocked} onClick={() => { if (call) mute(); setPicker(true); }}>
              <Paperclip size={15} />关联报告{reportIds.length ? ` · ${reportIds.length}` : ""}
            </Btn>
            {reportIds.map(id => {
              const report = chat.projects.find((item: D) => item.id === id);
              return report ? <span key={id} title={report.brief.period}>{report.brief.industry}</span> : null;
            })}
            {officeScopeLoading && <small role="status">正在读取当前报告…</small>}
          </div>
          <div className="campus-chat-conversation">
            {embeddedRole && <details className="campus-chat-starters" open={!chat.session?.messages?.length}>
              <summary>推荐问题</summary>
              {[...(reportIds.length ? [officeRoles[embeddedRole].question] : []), campusRoleStarters[embeddedRole]]
                .map(question => <button key={question} type="button" className="campus-chat-starter" disabled={blocked}
                  onClick={() => { chat.setDraft(question); input.current?.focus(); }}>{question}</button>)}
            </details>}
            {messageStream}
          </div>
          <div className="campus-chat-voice">
            {call ? <>
              <Btn type="button" aria-pressed={muted} onClick={() => muted ? setMuted(false) : mute()}>
                {muted ? <MicOff size={16} /> : <Mic size={16} />}{muted ? "开启麦克风" : "静音"}
              </Btn>
              {isPlaying && <Btn type="button" onClick={voice.stop}><Square size={15} />打断</Btn>}
              <Btn type="button" onClick={hangUp}><PhoneOff size={16} />挂断</Btn>
            </> : <Btn type="button" disabled={!canCall || blocked || uncertain || officeScopeLoading}
              onClick={() => startCall(officeRole || "guide")}><Phone size={16} />语音通话</Btn>}
            {(call || canPreviewReply) && <Btn type="button" aria-pressed={captions}
              onClick={() => setCaptions(value => !value)}><Captions size={16} />字幕</Btn>}
            {canPreviewReply && !call && <Btn type="button" onClick={() => isPlaying ? voice.stop() : void voice.speak(latest.id)}>
              <Volume2 size={16} />{isPlaying ? "停止播报" : "试听回复"}
            </Btn>}
            {call && <small role="status">{status}</small>}
          </div>
          {subtitle && <SpeechCaption key={spoken?.id} text={subtitle} readProgress={voice.playbackProgress} />}
          {composer}
        </>}
        <ErrorNote error={actionError} />
        {chat.error && <div className="industry-chat-error"><ErrorNote error={chat.error} />
          <Btn type="button" onClick={() => void chat.load()}>重新读取</Btn></div>}
        {source && <Portal><Citation value={source} onClose={() => setSource(null)} /></Portal>}
      </section>
    );
    const scopeMessage = officeScopeLoading && (officeError === "missing" ? "此研究已不存在。" :
      officeError ? "未能同步关联研究。" :
        officeProject ? "本项目暂时没有可关联的报告。" : "正在读取关联研究…");
    return (
      <section className={`industry-chat-panel digital industry-office-panel${embedded ? " pixel-desk-chat" : ""}`}>
        <header className="industry-call-header">
          <Btn type="button" className="industry-call-back" aria-label={scopedOffice ? "返回研究所" : "返回文字问答"}
            onClick={() => { hangUp(); go(scopedOffice ? "home" : "assistant"); }}>
            <ArrowLeft size={17} /><span>{scopedOffice ? "返回研究所" : "文字问答"}</span>
          </Btn>
          <h1>{embedded ? roleInDesk.name : "研序研究所"}</h1>
          <div className="industry-call-header-tools">
            <Btn type="button" disabled={blocked || !!pinnedReport || scopedOffice} aria-label="关联报告"
              onClick={() => { if (call) mute(); setPicker(true); }}>
              <Paperclip size={16} /><span>报告</span>{pinnedReport ? "1" : chat.session?.run_ids?.length || 0}
            </Btn>
            <Btn type="button" aria-label={embedded ? "历史对话" : "对话记录"}
              onClick={() => {
                if (embedded) { if (call) mute(); setHistory(true); }
                else setConversation("read");
              }}>
              <MessageSquare size={16} /><span>{embedded ? "历史对话" : "对话记录"}</span>
            </Btn>
          </div>
        </header>
        <div className="industry-call-body">
          {embedded ? <div className="industry-chat-feed">
            <div className="industry-office-conversation">
              <strong>{pinnedReport ? officeProject?.brief.industry + " · 本轮引用此报告" : roleInDesk.focus}</strong>
              {call && <p role="status">{status}</p>}
              {scopeMessage && <p role="status">{scopeMessage}</p>}
              {officeError === "offline" && <Btn type="button" onClick={retryOffice}>重新读取项目</Btn>}
              {!scopeMessage && <button className="text-button" type="button"
                onClick={() => { chat.setDraft(roleInDesk.question); input.current?.focus(); }}>{roleInDesk.question}</button>}
              {subtitle && <SpeechCaption key={spoken?.id} text={subtitle} readProgress={voice.playbackProgress} />}
            </div>
            {messageStream}
          </div> : <section className="industry-office-world" aria-label="像素研究所">
            {officeProject && <div className="industry-office-project">
              <span><strong>{officeProject.brief.industry}</strong> · {pinnedReport ? "本轮引用此报告" : statuses[officeProject.status] || "研究项目"}</span>
              <a href={`#/${pinnedReport ? "report" : "workspace"}/${officeProject.id}`}>
                {pinnedReport ? "返回报告" : "查看研究过程"} <ArrowUpRight size={14} />
              </a>
            </div>}
            <ResearchOffice project={officeError ? null : officeProject} focused={resident} interaction={status} onSelect={chooseResident} />
            {subtitle && <SpeechCaption key={spoken?.id} text={subtitle} readProgress={voice.playbackProgress} />}
          </section>}
          <footer className="industry-call-controls" aria-label="数字人操作">
            {!call ? (
              <>
                <Btn type="button" primary={canCall} disabled={!canCall || blocked || uncertain || officeScopeLoading}
                  onClick={() => startCall(resident || officeRole || "guide")}>
                  <Phone size={19} /><span>{canCall ? "开始语音通话" : "语音通话"}</span>
                </Btn>
                <Btn type="button" aria-pressed={captions} disabled={!canCall && !canPreviewReply}
                  onClick={() => setCaptions(!captions)}>
                  <Captions size={19} /><span>字幕</span>
                </Btn>
                {canPreviewReply && (
                  <Btn type="button" primary onClick={() => isPlaying ? voice.stop() : void voice.speak(latest.id)}>
                    {isPlaying ? <Square size={17} /> : <Volume2 size={19} />}
                    <span>{isPlaying ? "停止播报" : "试听回复"}</span>
                  </Btn>
                )}
              </>
            ) : (
              <>
                <Btn type="button" aria-label={muted || voice.error ? "开启麦克风" : "关闭麦克风"}
                  aria-pressed={muted || !!voice.error} onClick={() => {
                    if (!muted && !voice.error) mute();
                    else { voice.stop(); setMuted(false); void voice.record(text => void sendQuestion(text)); }
                  }} disabled={blocked || uncertain || ["recognizing", "preparing", "speaking"].includes(voice.state)}>
                  {muted || voice.error ? <MicOff size={20} /> : <Mic size={20} />}<span>麦克风</span>
                </Btn>
                <Btn type="button" onClick={() => { mute(); if (embedded) input.current?.focus(); else setConversation("write"); }}>
                  <Keyboard size={20} /><span>打字</span>
                </Btn>
                <Btn type="button" aria-pressed={captions} onClick={() => setCaptions(!captions)}>
                  <Captions size={20} /><span>字幕</span>
                </Btn>
                {isPlaying && <Btn type="button" onClick={voice.stop}><Square size={17} /><span>打断</span></Btn>}
                <Btn type="button" className="industry-call-end" onClick={hangUp}><PhoneOff size={20} /><span>挂断</span></Btn>
              </>
            )}
          </footer>
          {embedded && composer}
          <ErrorNote error={actionError} />
          {chat.error && <div className="industry-chat-error">
            <ErrorNote error={chat.error} />
            <Btn onClick={() => void chat.load()}><RefreshCw size={13} />重新读取</Btn>
          </div>}
        </div>
        {!embedded && conversation && !source && !history && !picker && <Portal>
          <Modal title={selectedRole && conversation === "write" ? `与${selectedRole.name}对话` : "对话记录"}
            onClose={closeConversation} dismissOnBackdrop
            className="industry-call-drawer" overlayClassName="industry-call-drawer-overlay"
            initialFocus={conversation === "write" ? "[data-call-composer]" : undefined}>
            {selectedRole && conversation === "write" ? <div className="industry-office-conversation">
              <strong>{pinnedReport ? officeProject?.brief.industry + " · " : ""}{selectedRole.focus}</strong>
              {scopeMessage && <p role="status">{scopeMessage}</p>}
              {officeError === "offline" && <Btn type="button" onClick={retryOffice}>重新读取项目</Btn>}
              {resident && <div className="industry-call-drawer-tools">
                <Btn type="button" onClick={() => chat.setDraft(selectedRole.question)}>{selectedRole.question}</Btn>
                <Btn type="button" disabled={!canCall || blocked || uncertain || officeScopeLoading}
                  onClick={() => startCall(resident)}><Phone size={16} />语音通话</Btn>
              </div>}
            </div> : <div className="industry-call-drawer-tools">
              <Btn type="button" disabled={blocked} onClick={() => { if (call) mute(); setHistory(true); }}>
                <History size={15} />历史对话
              </Btn>
              <Btn type="button" disabled={blocked} onClick={() => { hangUp(); void act(() => chat.create()); }}>
                <Plus size={15} />新建
              </Btn>
              <Btn type="button" disabled={blocked || !chat.session}
                onClick={() => { hangUp(); void act(() => chat.remove()); }}>
                <Trash2 size={15} />删除
              </Btn>
            </div>}
            {messageStream}
            {composer}
          </Modal>
        </Portal>}
        {dialogs}
      </section>
    );
  }
  return (
    <section className={"industry-chat-panel " + (compact ? "compact" : "")}>
      <header className="industry-chat-header">
        <div>
          <img className={"industry-expert-avatar " + (voice.state === "speaking" ? "speaking" : "")}
            src={campusAsset("researchers/reader.png")} alt="" />
          <strong>行研助手</strong>
          <small>{chat.session?.title || "新的对话"}</small>
        </div>
        <div>
          {!compact && (
            <Btn type="button" className="industry-digital-toggle"
              onClick={() => go(embedded ? "home" : "assistant/digital")}>
              <Radio size={16} />进入研究所
            </Btn>
          )}
          <button
            className="icon-button"
            title="新建对话"
            aria-label="新建对话"
            disabled={blocked}
            onClick={() => { hangUp(); void act(() => chat.create()); }}
          >
            <Plus size={18} />
          </button>
          <button
            className="icon-button"
            title="对话历史"
            aria-label="对话历史"
            disabled={blocked}
            onClick={() => { if (call) mute(); setHistory(true); }}
          >
            <History size={18} />
          </button>
          <button
            className="icon-button"
            title="删除当前对话"
            aria-label="删除当前对话"
            disabled={blocked || !chat.session}
            onClick={() => { hangUp(); void act(() => chat.remove()); }}
          >
            <Trash2 size={16} />
          </button>
          {compact && (
            <>
              <button
                className="icon-button"
                title="打开完整问答页"
                aria-label="打开完整问答页"
                onClick={() => {
                  chat.setOpen(false);
                  go("assistant");
                }}
              >
                <ArrowUpRight size={18} />
              </button>
              <button
                className="icon-button"
                title="关闭助手"
                aria-label="关闭助手"
                onClick={() => chat.setOpen(false)}
              >
                <X size={19} />
              </button>
            </>
          )}
        </div>
      </header>
      <div className="industry-chat-scope">
        <button disabled={blocked} onClick={() => { if (call) mute(); setPicker(true); }}>
          <Paperclip size={14} />
          关联报告 {chat.session?.run_ids?.length || 0}
        </button>
        {current && !chat.session?.run_ids.includes(current.id) && (
          <button
            disabled={blocked}
            onClick={() =>
              void act(() =>
                chat.attach([...(chat.session?.run_ids || []), current.id]),
              )
            }
          >
            关联当前报告
          </button>
        )}
        <div>
          {chat.session?.reports?.map((r: D) => (
            <span key={r.project_id}>
              {r.industry} · {r.period}
            </span>
          ))}
        </div>
      </div>
      <ErrorNote error={actionError} />
      {chat.error && (
        <div className="industry-chat-error">
          <ErrorNote error={chat.error} />
          <Btn onClick={() => void chat.load()}>
            <RefreshCw size={13} />
            重新读取
          </Btn>
        </div>
      )}
      <div className="industry-chat-feed">{messageStream}</div>
      {composer}
      {dialogs}
    </section>
  );
}
export function AssistantPage({ digital = false, officeProjectId, officeRole, embedded = false, returnTo, onModelSettings }: {
  digital?: boolean; officeProjectId?: string; officeRole?: OfficeRole; embedded?: boolean; returnTo?: string;
  onModelSettings?: () => void;
}) {
  if (embedded && returnTo) return <AssistantPanel key={[officeProjectId, officeRole].join(":")}
    digital embedded officeProjectId={officeProjectId} officeRole={officeRole} returnTo={returnTo} onModelSettings={onModelSettings} />;
  return (
    <div className={`industry-chat-page${digital ? " industry-call-page" : ""}`}>
      <AssistantPanel key={digital ? [officeProjectId || "digital", officeRole].join(":") : "text"} digital={digital}
        officeProjectId={officeProjectId} officeRole={officeRole} embedded={embedded} />
    </div>
  );
}
export function clampPosition(
  x: number,
  y: number,
  width: number,
  height: number,
) {
  return {
    x: Math.max(8, Math.min(x, width - 62)),
    y: Math.max(8, Math.min(y, height - 62)),
  };
}
export function FloatingAssistant({ hidden = false }: { hidden?: boolean }) {
  const chat = useChat();
  const [position, setPosition] = useState<{ x: number; y: number } | null>(
    () => {
      try {
        const p = JSON.parse(read("position"));
        return Number.isFinite(p?.x) &&
          Number.isFinite(p?.y) &&
          typeof window !== "undefined"
          ? clampPosition(p.x, p.y, innerWidth, innerHeight)
          : null;
      } catch {
        return null;
      }
    },
  );
  const dragging = useRef<any>(null),
    closeButton = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const resize = () =>
      setPosition((p) =>
        p ? clampPosition(p.x, p.y, innerWidth, innerHeight) : null,
      );
    addEventListener("resize", resize);
    return () => removeEventListener("resize", resize);
  }, []);
  useEffect(() => {
    if (!chat.open || hidden) return;
    const prior = document.activeElement as HTMLElement;
    closeButton.current
      ?.querySelector<HTMLButtonElement>('button[aria-label="关闭助手"]')
      ?.focus();
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector(".overlay"))
        chat.setOpen(false);
    };
    const closeOutside = (e: MouseEvent) => {
      if (e.target instanceof Element &&
          !e.target.closest(".industry-chat-drawer, .industry-ai-orb") &&
          !document.querySelector(".overlay")) chat.setOpen(false);
    };
    addEventListener("keydown", escape);
    document.addEventListener("click", closeOutside, true);
    return () => {
      removeEventListener("keydown", escape);
      document.removeEventListener("click", closeOutside, true);
      prior?.focus();
    };
  }, [chat.open, hidden]);
  if (hidden) return null;
  return (
    <>
      {chat.open && (
        <div
          className="industry-chat-drawer"
          ref={closeButton}
          role="dialog"
          aria-label="行业AI问答助手"
        >
          <AssistantPanel compact />
        </div>
      )}
      <button
        className="industry-ai-orb"
        title="AI助手 · 可拖动"
        aria-label="打开或关闭AI助手，可拖动位置"
        aria-expanded={chat.open}
        style={
          position
            ? {
                left: position.x,
                top: position.y,
                right: "auto",
                bottom: "auto",
              }
            : {}
        }
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          dragging.current = {
            sx: e.clientX,
            sy: e.clientY,
            x: rect.left,
            y: rect.top,
            moved: false,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = dragging.current;
          if (!d) return;
          if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 6)
            d.moved = true;
          if (d.moved)
            setPosition(
              clampPosition(
                d.x + e.clientX - d.sx,
                d.y + e.clientY - d.sy,
                innerWidth,
                innerHeight,
              ),
            );
        }}
        onPointerUp={(e) => {
          const d = dragging.current;
          dragging.current = null;
          if (!d) return;
          if (d.moved) {
            const p = clampPosition(
              d.x + e.clientX - d.sx,
              d.y + e.clientY - d.sy,
              innerWidth,
              innerHeight,
            );
            setPosition(p);
            write("position", JSON.stringify(p));
          } else chat.setOpen(!chat.open);
        }}
        onPointerCancel={() => {
          dragging.current = null;
        }}
        onClick={(e) => {
          if (e.detail === 0) chat.setOpen(!chat.open);
        }}
      >
        <Sparkles size={21} />
        <span>AI</span>
      </button>
    </>
  );
}
