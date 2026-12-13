import { allChapterKeys, chapterMeta, type D } from "./domain";
import { Btn, ErrorNote, Modal } from "./shared";
import { publishedChapter } from "./writing";
import { buildSlides, SlideEditor } from "../../shared/reportSlides";

export function createSlides(r: D, caps: D) {
  const chapters = allChapterKeys(r.brief)
    .filter((k) => publishedChapter(r, k))
    .map((key) => ({ key, title: r.research_plan?.tasks?.find((t:D)=>t.key===key)?.title || chapterMeta(r.brief, caps, key).title }));
  return buildSlides(r, chapters);
}
export function ReportSlides({
  report,
  caps,
  onClose,
}: {
  report: D;
  caps: D;
  onClose: () => void;
}) {
  return (
    <SlideEditor
      initial={() => createSlides(report, caps)}
      onClose={onClose}
      Btn={Btn}
      ErrorNote={ErrorNote}
      Modal={Modal}
    />
  );
}
