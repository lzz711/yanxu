import type { OfficePoint } from "./officeWorld";
import { onMap } from "./campusMap";

function station(id: string, name: string, marker: OfficePoint, entrance: OfficePoint) {
  return { id, name, marker: onMap(...marker), entrance: onMap(...entrance) };
}

export const campusRooms = {
  reception: { name: "接待门", arrival: onMap(429, 880), stations: [
    station("new", "接待桌", [283, 824], [310, 873]),
    station("reception", "项目柜", [204, 811], [249, 892]),
    station("assistant", "问答角", [374, 853], [389, 883]),
  ] },
  archive: { name: "档案馆", arrival: onMap(540, 567), stations: [
    station("archive", "本轮资料柜", [486, 466], [500, 542]),
    station("documents", "资料导入台", [413, 516], [408, 545]),
  ] },
  planning: { name: "温室议事庭", arrival: onMap(989, 670), stations: [
    station("board", "计划白板", [986, 574], [984, 644]),
    station("plan", "会议桌", [861, 629], [869, 687]),
  ] },
  research: { name: "研究主楼", arrival: onMap(1200, 474), stations: [
    station("workspace", "任务台", [1219, 365], [1208, 456]),
    station("team", "研究员名册", [1456, 373], [1443, 460]),
  ] },
  review: { name: "钟楼花园", arrival: onMap(755, 274), stations: [
    station("review", "证据核对台", [754, 204], [755, 274]),
    station("quality", "研究质量墙", [844, 237], [839, 291]),
  ] },
  reading: { name: "阅览与印刷室", arrival: onMap(369, 233), stations: [
    station("report", "阅读桌", [284, 176], [290, 227]),
    station("export", "打印台", [463, 179], [461, 233]),
  ] },
} as const;
export type CampusRoom = keyof typeof campusRooms;
export const roomKeys = Object.keys(campusRooms) as CampusRoom[];
export function isCampusRoom(value?: string): value is CampusRoom {
  return !!value && Object.hasOwn(campusRooms, value);
}

function resident(name: string, room: CampusRoom, position: OfficePoint,
  focus: string, question: string, chapter?: string) {
  return { name, actor: name, room, position: onMap(...position), focus, question, chapter };
}

export const campusRoles = {
  market: resident("市场研究员", "research", [1138, 458], "供需、增速和可比口径", "市场规模和销量分别采用了哪些统计口径？", "market"),
  chain: resident("产业链研究员", "research", [1252, 469], "上下游、价值分布和关键依赖", "哪些上游环节影响整条产业链？", "chain"),
  competition: resident("竞争研究员", "research", [1381, 469], "企业比较与市场份额", "哪些企业有可以直接比较的销售数据？", "competition"),
  policy: resident("政策研究员", "research", [1498, 478], "政策时点、适用条件和观察效果", "本轮来源有哪些已经实施的政策？", "policy"),
  regional: resident("区域研究员", "research", [1623, 479], "地区布局与产业集群", "哪些区域差异有同口径数据支持？", "regional"),
  trends: resident("趋势研究员", "research", [679, 475], "历史驱动与情景条件", "报告提到了哪些趋势和关键观察指标？", "trends"),
  risks: resident("风险研究员", "research", [1192, 637], "业务风险、约束与验证线索", "哪些风险有直接证据？", "risks"),
  custom: resident("专题研究员", "research", [804, 366], "用户问题和自定义专题", "报告如何回应本轮自定义研究问题？", "custom"),
  guide: resident("研究主控", "planning", [1054, 649], "范围、计划和章节分工", "这份报告最值得先看哪几章？", "scope"),
  archive: resident("资料管理员", "archive", [573, 533], "原文、发布机构和统计口径", "报告中的核心数字来自哪些原始资料？"),
  reviewer: resident("证据复核员", "review", [889, 293], "证据支持程度和待核实结论", "哪些结论仍需核对，相关原文在哪里？"),
  editor: resident("报告编辑", "reading", [386, 232], "阶段成果、采纳章节和交付", "报告的核心判断是什么，哪些章节还要复核？"),
};
export type OfficeRole = keyof typeof campusRoles;
export const campusRoleStarters: Record<OfficeRole, string> = {
  market: "判断一个行业的需求在增长，应该先看哪些指标？",
  chain: "怎么判断产业链上哪个环节更有议价能力？",
  competition: "比较头部企业的市场份额时，应该统一哪些口径？",
  policy: "怎么区分政策目标、已生效的规则和实际效果？",
  regional: "比较两个地区的产业集群，可以从哪些维度入手？",
  trends: "如何挑选能提前反映行业变化的指标？",
  risks: "怎么判断一个行业的供给过剩风险？",
  custom: "怎样把一个宽泛的行业问题拆成能验证的小问题？",
  guide: "第一次研究一个行业，应该怎么安排研究计划？",
  archive: "怎么查到行业数据的原始出处和统计口径？",
  reviewer: "如何检查一条证据是否真的支持报告结论？",
  editor: "一份行业研报的摘要应该交代哪些关键信息？",
};
export const roleKeys = Object.keys(campusRoles) as OfficeRole[];
export function isOfficeRole(value?: string): value is OfficeRole {
  return !!value && Object.hasOwn(campusRoles, value);
}
