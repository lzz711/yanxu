import { useState } from "react";
import { campusAsset } from "./campusAssets";

const portraits = new Map([
  ["研究主控", "scope"],
  ["市场研究员", "market"],
  ["产业链研究员", "chain"],
  ["竞争研究员", "competition"],
  ["政策研究员", "policy"],
  ["区域研究员", "regional"],
  ["趋势研究员", "trends"],
  ["风险研究员", "risks"],
  ["专题研究员", "custom"],
  ["资料管理员", "librarian"],
  ["证据复核员", "reviewer"],
  ["终审编辑", "reviewer"],
  ["报告编辑", "editor"],
  ["你", "reader"],
  ["系统", "system"],
  ["研究系统", "system"],
]);

export function ResearcherAvatar({
  actor,
  compact = false,
}: {
  actor: string;
  compact?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const portrait = portraits.get(actor);
  const showPortrait = portrait && failed !== portrait;
  const tone = actor.includes("主控")
    ? "controller"
    : actor.includes("复核")
      ? "review"
      : "";

  return (
    <span
      aria-hidden="true"
      className={`agent-avatar ${tone}${compact ? " researcher-avatar-compact" : ""}${showPortrait ? " researcher-avatar-portrait" : ""}`}
    >
      {showPortrait ? (
        <img
          src={campusAsset(`researchers/${portrait}.png`)}
          alt=""
          decoding="async"
          onError={() => setFailed(portrait)}
        />
      ) : (
        actor.slice(0, 1)
      )}
    </span>
  );
}
