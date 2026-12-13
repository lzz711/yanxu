import { useState } from "react";
import { Modal } from "./shared";
import { emergingCatalog, industryGroups, officialCatalog, sectors } from "./industryCatalog";

export function IndustryPicker({ onClose, onPick }: {
  onClose: () => void;
  onPick: (industry: string) => void;
}) {
  const [tab, setTab] = useState<"sectors" | "official">("sectors");
  return (
    <Modal title="浏览行业" onClose={onClose}>
      <div className="segmented" role="group" aria-label="目录类型">
        <button type="button" aria-pressed={tab === "sectors"} onClick={() => setTab("sectors")}>常见研究赛道</button>
        <button type="button" aria-pressed={tab === "official"} onClick={() => setTab("official")}>国家统计分类</button>
      </div>
      {tab === "sectors" ? (
        <>
          <div className="industry-picker-options">
            {sectors.map(({ name }) => <button type="button" key={name} onClick={() => onPick(name)}>{name}</button>)}
          </div>
          <a className="industry-picker-source" href={emergingCatalog} target="_blank" rel="noreferrer">
            参考：国家统计局战略性新兴产业分类
          </a>
        </>
      ) : (
        <>
          <a className="industry-picker-source" href={officialCatalog} target="_blank" rel="noreferrer">
            国民经济行业分类 GB/T 4754—2017 · 20 个门类、97 个大类
          </a>
          <div className="industry-picker-groups">
            {industryGroups.map(group => (
              <details key={group.code}>
                <summary>{group.name}</summary>
                <div className="industry-picker-options">
                  {group.items.map(({ name, code }) => (
                    <button type="button" key={code} onClick={() => onPick(name)}>
                      <small>{code}</small> {name}
                    </button>
                  ))}
                </div>
              </details>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}
