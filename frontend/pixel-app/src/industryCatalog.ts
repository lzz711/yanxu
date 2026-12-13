// GB/T 4754—2017 (with amendment 1), sections and two-digit divisions.
export const officialCatalog = "https://www.stats.gov.cn/sj/tjbz/gmjjhyfl/index.html";
export const emergingCatalog = "https://www.stats.gov.cn/zs/tjws/tjbz/202301/t20230101_1903710.html";

const groups: [string, string, number, string][] = [
  ["A", "农、林、牧、渔业", 1, "农业|林业|畜牧业|渔业|农、林、牧、渔专业及辅助性活动"],
  ["B", "采矿业", 6, "煤炭开采和洗选业|石油和天然气开采业|黑色金属矿采选业|有色金属矿采选业|非金属矿采选业|开采专业及辅助性活动|其他采矿业"],
  ["C", "制造业", 13, "农副食品加工业|食品制造业|酒、饮料和精制茶制造业|烟草制品业|纺织业|纺织服装、服饰业|皮革、毛皮、羽毛及其制品和制鞋业|木材加工和木、竹、藤、棕、草制品业|家具制造业|造纸和纸制品业|印刷和记录媒介复制业|文教、工美、体育和娱乐用品制造业|石油、煤炭及其他燃料加工业|化学原料和化学制品制造业|医药制造业|化学纤维制造业|橡胶和塑料制品业|非金属矿物制品业|黑色金属冶炼和压延加工业|有色金属冶炼和压延加工业|金属制品业|通用设备制造业|专用设备制造业|汽车制造业|铁路、船舶、航空航天和其他运输设备制造业|电气机械和器材制造业|计算机、通信和其他电子设备制造业|仪器仪表制造业|其他制造业|废弃资源综合利用业|金属制品、机械和设备修理业"],
  ["D", "电力、热力、燃气及水生产和供应业", 44, "电力、热力生产和供应业|燃气生产和供应业|水的生产和供应业"],
  ["E", "建筑业", 47, "房屋建筑业|土木工程建筑业|建筑安装业|建筑装饰、装修和其他建筑业"],
  ["F", "批发和零售业", 51, "批发业|零售业"],
  ["G", "交通运输、仓储和邮政业", 53, "铁路运输业|道路运输业|水上运输业|航空运输业|管道运输业|多式联运和运输代理业|装卸搬运和仓储业|邮政业"],
  ["H", "住宿和餐饮业", 61, "住宿业|餐饮业"],
  ["I", "信息传输、软件和信息技术服务业", 63, "电信、广播电视和卫星传输服务|互联网和相关服务|软件和信息技术服务业"],
  ["J", "金融业", 66, "货币金融服务|资本市场服务|保险业|其他金融业"],
  ["K", "房地产业", 70, "房地产业"],
  ["L", "租赁和商务服务业", 71, "租赁业|商务服务业"],
  ["M", "科学研究和技术服务业", 73, "研究和试验发展|专业技术服务业|科技推广和应用服务业"],
  ["N", "水利、环境和公共设施管理业", 76, "水利管理业|生态保护和环境治理业|公共设施管理业|土地管理业"],
  ["O", "居民服务、修理和其他服务业", 80, "居民服务业|机动车、电子产品和日用产品修理业|其他服务业"],
  ["P", "教育", 83, "教育"],
  ["Q", "卫生和社会工作", 84, "卫生|社会工作"],
  ["R", "文化、体育和娱乐业", 86, "新闻和出版业|广播、电视、电影和录音制作业|文化艺术业|体育|娱乐业"],
  ["S", "公共管理、社会保障和社会组织", 91, "中国共产党机关|国家机构|人民政协、民主党派|社会保障|群众团体、社会团体和其他成员组织|基层群众自治组织"],
  ["T", "国际组织", 97, "国际组织"],
];

export type IndustryChoice = { name: string; code?: string; aliases?: string[]; category?: string };

export const industryGroups = groups.map(([code, name, start, names]) => ({
  code, name,
  items: names.split("|").map((industry, offset) => ({
    name: industry, code: String(start + offset).padStart(2, "0"), category: name,
  })),
}));

export const sectors: IndustryChoice[] = [
  { name: "新能源汽车", aliases: ["新能源车", "电动车", "NEV"] },
  { name: "半导体", aliases: ["芯片", "集成电路", "IC"] },
  { name: "工业机器人", aliases: ["机器人", "机械臂", "工业自动化"] },
  { name: "人工智能", aliases: ["AI", "大模型"] },
  { name: "储能", aliases: ["新型储能", "电化学储能"] },
  { name: "光伏", aliases: ["太阳能", "光伏组件"] },
  { name: "航空航天", aliases: ["商业航天", "航空制造"] },
  { name: "创新药", aliases: ["生物医药", "新药"] },
  { name: "智能驾驶", aliases: ["自动驾驶", "辅助驾驶", "ADAS"] },
  { name: "动力电池", aliases: ["锂电池", "锂电"] },
  { name: "氢能", aliases: ["氢燃料", "燃料电池"] },
  { name: "低空经济", aliases: ["无人机", "eVTOL"] },
  { name: "数据中心", aliases: ["算力", "IDC"] },
  { name: "跨境电商", aliases: ["跨境电子商务"] },
  { name: "新材料", aliases: ["先进材料"] },
  { name: "绿色环保", aliases: ["节能环保", "环保产业"] },
];

const choices = [
  ...sectors,
  ...industryGroups.flatMap(({ code, name, items }) => [{ name, code }, ...items]),
];

export function matchIndustries(input: string, limit = 7): IndustryChoice[] {
  const key = input.normalize("NFKC").trim().toLowerCase();
  if (!key) return [];
  const matches = choices.flatMap((choice: IndustryChoice) => {
    const names = [choice.name, choice.code || "", ...(choice.aliases || [])].map(s => s.toLowerCase());
    const score = names.includes(key) ? 0 : names.some(s => s.startsWith(key)) ? 1
      : names.some(s => s.includes(key)) ? 2 : -1;
    return score < 0 ? [] : [{ choice, score }];
  });
  return matches.sort((a, b) => a.score - b.score).slice(0, limit).map(item => item.choice);
}
