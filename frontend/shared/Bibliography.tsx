import { referenceLabel } from "./reportEditorial";
type Source = Record<string, any>;

export function Bibliography({ sources, inspect }: { sources: Source[]; inspect?: (source: Source) => void }) {
  return <ol className="reference-list" style={{listStyle:"none",padding:0,margin:"1em 0"}}>
    {sources.map((source, i) => {
      const url = /^https?:\/\//i.test(source.url || "") ? source.url : null;
      const label = referenceLabel(source);
      return <li key={source.id} style={{display:"grid",gridTemplateColumns:"2.6em minmax(0,1fr)",
        padding:0,margin:"0 0 .85em",textAlign:"left",lineHeight:1.75,breakInside:"avoid"}}>
        <span>[{i+1}]</span>
        <span style={{overflowWrap:"anywhere"}}>
          {url ? <a href={url} target="_blank" rel="noopener noreferrer"
            style={{color:"inherit",textDecoration:"underline",textDecorationColor:"currentColor",textUnderlineOffset:4,textDecorationThickness:"0.5px"}}>{label}</a> : label}
          {inspect && <button type="button" className="chapter-rewrite-action" onClick={() => inspect(source)}>查看依据</button>}
        </span>
      </li>;
    })}
  </ol>;
}
