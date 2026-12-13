import asyncio,ipaddress,socket,re,io
from urllib.parse import urlsplit,urljoin
from html.parser import HTMLParser
import httpx
from pypdf import PdfReader

class Text(HTMLParser):
 def __init__(self):super().__init__();self.out=[];self.hidden=0
 def handle_starttag(self,t,a):
  if t in ('script','style','nav','footer'):self.hidden+=1
 def handle_endtag(self,t):
  if t in ('script','style','nav','footer'):self.hidden=max(0,self.hidden-1)
 def handle_data(self,d):
  if not self.hidden and d.strip():self.out.append(d.strip())

def public_url(url):
 p=urlsplit(url)
 if p.scheme not in ('https','http') or not p.hostname or p.username or p.password or p.port not in (None,80,443):raise ValueError('请使用公开网站的标准网页链接')
 addresses=socket.getaddrinfo(p.hostname,p.port or (443 if p.scheme=='https' else 80),type=socket.SOCK_STREAM)
 if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):raise ValueError('不支持本机、内网或保留地址')
 return url

async def fetch(url):
 async with httpx.AsyncClient(timeout=22,trust_env=False) as client:
  for _ in range(4):
   await asyncio.to_thread(public_url,url)
   async with client.stream('GET',url,headers={'User-Agent':'IndustryResearch/1.0'}) as r:
    if r.is_redirect:
     url=urljoin(url,r.headers.get('location',''));continue
    r.raise_for_status();raw=b''
    async for part in r.aiter_bytes():
     raw+=part
     if len(raw)>8*1024*1024:raise ValueError('来源过大，请拆分后导入')
    if raw.startswith(b'%PDF-'):return pdf(raw)
    encoding=r.encoding or 'utf-8'
    charset=re.search(rb'charset\s*=\s*["\x27]?([\w-]+)',raw[:4000],re.I)
    if charset and charset[1].lower() in (b'utf-8',b'utf8',b'gb2312',b'gbk',b'gb18030'):encoding=charset[1].decode('ascii')
    text=raw.decode(encoding,errors='replace');p=Text();p.feed(text)
    title=re.search(r'<title[^>]*>(.*?)</title>',text,re.S|re.I)
    return {'text':'\n'.join(p.out)[:250000],'title':re.sub('<[^>]+>','',title[1]).strip() if title else url,'url':url}
 raise ValueError('来源重定向过多')

class ScannedPDF(ValueError):
 def __init__(self,page_count):
  self.page_count=page_count
  super().__init__('本地无法提取足够文字。扫描版可勾选 OCR，或导入已识别的 PDF。')

def pdf(raw):
 if len(raw)>15*1024*1024 or not raw.startswith(b'%PDF-'):raise ValueError('请上传不超过15MB的PDF')
 r=PdfReader(io.BytesIO(raw),strict=False)
 if r.is_encrypted or len(r.pages)>250:raise ValueError('暂不支持加密或超过250页的PDF')
 pages=[(p.extract_text() or '')[:60000] for p in r.pages]
 if sum(len(p.strip()) for p in pages)<100:raise ScannedPDF(len(pages))
 if sum(map(len,pages))>1500000:raise ValueError('文档文字过多，请拆分后导入')
 return {'text':'\n'.join(pages),'pages':pages}
