"""Generate static localized landing pages from the committed homepage template."""
from argparse import ArgumentParser
from html import escape
from html.parser import HTMLParser
from pathlib import Path
import json,re

ROOT=Path(__file__).resolve().parent.parent
TEMPLATE=(ROOT/'_website/homepage.template.html').read_text()
HOST=(ROOT/'CNAME').read_text().strip()
FLUX=HOST.startswith('flux.')
LANGS={'en': ('en','English','/en/'), 'zh': ('zh-Hans','简体中文','/zh-hans/')}
LANGS.update({l:(tag,label,'/'+l+'/') for l,tag,label in [
    ('zh-hant','zh-Hant','繁體中文'),('ja','ja','日本語'),('ko','ko','한국어'),
    ('de','de','Deutsch'),('es','es','Español'),('fr','fr','Français'),('it','it','Italiano'),
]})
if not FLUX: LANGS['pt-br']=('pt-BR','Português (Brasil)','/pt-br/')
LABELS=dict(en='Language',zh='语言',ja='言語',ko='언어',de='Sprache',es='Idioma',fr='Langue',it='Lingua',
            **{'zh-hant':'語言','pt-br':'Idioma'})
DEFAULT='en' if FLUX else 'zh'
BASE='https://'+HOST

def canonical_path(loc):
    return '/' if loc==DEFAULT else LANGS[loc][2]
def guides_path(loc):
    return '/guides/'+('zh-hans' if loc=='zh' else loc)+'/'

def menu(loc,cls):
    items=''.join(f'<li><a href="{v[2]}" hreflang="{v[0]}" lang="{v[0]}" data-homepage-language="{l}"'
                  +(' aria-current="true"' if l==loc else '')+f'>{v[1]}</a></li>' for l,v in LANGS.items())
    return (f'<details class="site-language"><summary class="{cls}" aria-label="{LABELS[loc]}">'
            f'<span aria-hidden="true">◎</span> {LANGS[loc][1]}</summary><ul>{items}</ul></details>')

VOID=set('area base br col embed hr img input link meta param source track wbr'.split())

class Parsed(HTMLParser):
    def __init__(self,s):
        super().__init__(convert_charrefs=False)
        self.s=s
        self.lines=[0]+[m.end() for m in re.finditer('\n',s)]
        self.open=[]
        self.tags=[]
        self.feed(s)
    def off(self):
        l,c=self.getpos()
        return self.lines[l-1]+c
    def handle_starttag(self,t,a):
        start=self.off(); end=start+len(self.get_starttag_text())
        row=[t,dict(a),start,end,end,end]
        self.tags.append(row)
        if t not in VOID:self.open.append(row)
    handle_startendtag=handle_starttag
    def handle_endtag(self,t):
        for i in range(len(self.open)-1,-1,-1):
            if self.open[i][0]==t:
                start=self.off()
                self.open[i][4:]=[start,self.s.index('>',start)+1]
                del self.open[i:]
                return

def edit(s, edits):
    last=len(s)
    for a,b,v in sorted(edits,reverse=True):
        assert b<=last,(a,b,last)
        s=s[:a]+v+s[b:];last=a
    return s

def normalize(s):
    edits=[]
    for t,a,x,y,_,_ in Parsed(s).tags:
        html=s[x:y]
        new=re.sub(r'((?:href|src)=")(?!(?:[\w-]+:|[\/#?]))([^"]+)"',r'\1/\2"',html)
        if new!=html: edits.append((x,y,new))
    return edit(s,edits)

def flux_page(locale):
    edits=[]
    base=locale if locale in {'en','zh'} else 'en'
    for t,a,x,y,_,z in Parsed(TEMPLATE).tags:
        if t=='button' and a.get('class')=='lang-toggle':
            edits.append((x,z,menu(locale,'lang-toggle')))
            continue
        if 'lang-en' not in a and 'lang-zh' not in a: continue
        # Nested old labels in the replaced button are handled with the whole button above.
        if any(start<=x<stop for start,stop,_ in edits):continue
        if 'lang-'+base not in a: edits.append((x,z,''))
        else:
            html=re.sub(r'\s+lang-(?:en|zh)(?=\s|>)','',TEMPLATE[x:y])
            edits.append((x,y,html))
    s=edit(TEMPLATE,edits)
    s=re.sub(r'\n\s*function toggleLang\(\).*?\n\s*}\n','\n',s,count=1,flags=re.S)
    s=re.sub(r'\n\s*const savedLang = .*?(?=        // Carousel Logic)','\n',s,count=1,flags=re.S)
    s=re.sub(r'\n\s*(?:\.zh-active )?\[lang-(?:en|zh)\]\s*\{[^{}]*\}','',s)
    # Localize metadata using the existing localized homepage headline and lead.
    title={'en':'Flux Monitor – Mac & Mac mini Monitoring, Docker and Remote Access','zh':'浮光面板 Flux Monitor – Mac、Mac mini 监控与远程管理'}[base]
    description={'en':'Monitor your Mac mini or Mac: CPU, memory, processes, firewall, Docker and Nginx. Connect from iPhone or Android using Flux Remote.','zh':'在 Mac 或 Mac mini 上监控 CPU、内存、进程、端口、防火墙、Docker 和 Nginx；搭配 iPhone 或 Android 浮光远控。'}[base]
    return flux_translate(s,locale) if locale!=base else (s,title,description)

def flux_translate(s,loc):
    src=ROOT/'_website'/('flux-'+loc+'.txt')
    lines=src.read_text().strip().split('|')
    assert len(lines)==len(FLUX_FIELDS)+2, (loc,len(lines),len(FLUX_FIELDS)+2)
    mapped=dict(zip(FLUX_FIELDS,lines[2:]))
    matches=[r for r in Parsed(s).tags if r[3]<r[4] and r[0] in ('span','p','h2','h3','li','a')
             and '<' not in s[r[3]:r[4]] and r[2]>s.index('<body') and not r[1].get('data-homepage-language')
             and 'aria-hidden' not in r[1]]
    edits=[]
    for t,a,x,y,z,w in matches:
        original=' '.join(s[y:z].split())
        if original in mapped:
            edits.append((y,z,escape(mapped[original])))
            if a.get('href')=='/guides/en/':
                edits.append((x,y,s[x:y].replace('/guides/en/',guides_path(loc))))
    assert set(mapped) <= {' '.join(s[r[3]:r[4]].split()) for r in matches},loc
    return edit(s,edits),lines[0],lines[1]

FLUX_FIELDS=(ROOT/'_website/flux-fields.txt').read_text().splitlines() if FLUX else []

def noti_page(locale):
    scripts=[row for row in Parsed(TEMPLATE).tags if row[0]=='script' and 'const i18n =' in TEMPLATE[row[3]:row[4]]]
    assert len(scripts)==1
    script=scripts[0]
    base=locale if locale in {'en','zh'} else 'en'
    table=re.search(r'(?ms)^\s{12}'+base+r': \{\n(.*?)^\s{12}\}',TEMPLATE[script[3]:script[4]])[1]
    data={k:json.loads(v) for k,v in re.findall(r'(\w+): ("(?:\\.|[^"\\])*")',table)}
    if locale!=base:
        localized=json.loads((ROOT/'_website'/('noti-'+locale+'.json')).read_text())
        assert not (data.keys()-localized.keys()-{'app_store_badge','app_name'}), (locale,data.keys()-localized.keys())
        data.update(localized)
    edits=[(script[2],script[5],'')]
    for t,a,x,y,z,w in Parsed(TEMPLATE).tags:
        if t=='button' and a.get('id')=='lang-toggle':
            edits.append((x,w,menu(locale,'btn-lang')))
        elif a.get('data-i18n'):
            key=a['data-i18n']; html=re.sub(r'\s+data-i18n="[^"]+"','',TEMPLATE[x:y])
            if key=='nav_guides':
                html=html.replace('/guides/zh-hans/',guides_path(locale))
            edits.extend([(x,y,html),(y,z,data[key])])
        elif 'data-app-store-badge' in a:
            edits.append((x,y, f'<img src="{data["app_store_badge"]}" alt="{escape(data["app_store_alt"],quote=True)}">'))
    s=edit(TEMPLATE,edits)
    s=s.replace('</head>','<style>.nav-links > .btn-lang { display: inline-flex !important; white-space: nowrap; }</style>\n</head>',1)
    return s,data['page_title'],data['hero_subtitle']

def render(loc,path):
    s,t,d=(flux_page if FLUX else noti_page)(loc)
    s=re.sub(r'(<html\s+lang=")[^"]+(")',rf'\g<1>{LANGS[loc][0]}\2',s,count=1)
    s=re.sub(r'<title>.*?</title>','<title>'+escape(t)+'</title>',s,count=1,flags=re.S)
    s=re.sub(r'<meta name="description"\s+content="[^"]*">',f'<meta name="description" content="{escape(d,quote=True)}">',s,count=1)
    canonical=f'    <link rel="canonical" href="{BASE+canonical_path(loc)}">\n'
    alternates=[(v[0],canonical_path(l)) for l,v in LANGS.items()]+[('x-default','/')]
    canonical+=''.join(f'    <link rel="alternate" hreflang="{l}" href="{BASE+p}">\n' for l,p in alternates)
    if FLUX:
        page_url=BASE+canonical_path(loc)
        thumb=BASE+'/public/flux-share.jpg'
        language=LANGS[loc][0]
        og_locale={'en':'en_US','zh':'zh_CN','zh-hant':'zh_TW','de':'de_DE','es':'es_ES','fr':'fr_FR','it':'it_IT','ja':'ja_JP','ko':'ko_KR'}[loc]
        tags={'og:type':'website','og:site_name':'Flux Monitor','og:title':t,'og:description':d,'og:url':page_url,'og:image':thumb,'og:image:alt':'Flux Monitor dashboard','og:locale':og_locale}
        canonical+=''.join(f'    <meta property="{key}" content="{escape(value,quote=True)}">\n' for key,value in tags.items())
        tags={'twitter:card':'summary_large_image','twitter:title':t,'twitter:description':d,'twitter:image':thumb}
        canonical+=''.join(f'    <meta name="{key}" content="{escape(value,quote=True)}">\n' for key,value in tags.items())
        graph=[
            {'@type':'WebPage','@id':page_url+'#page','url':page_url,'name':t,'description':d,'inLanguage':language,'mainEntity':[{'@id':BASE+'/#flux-monitor'},{'@id':BASE+'/#flux-remote'}]},
            {'@type':'SoftwareApplication','@id':BASE+'/#flux-monitor','name':'Flux Monitor','operatingSystem':'macOS','applicationCategory':'UtilitiesApplication','url':page_url,'downloadUrl':'https://github.com/chentao1006/FluxMonitor/releases/latest/download/FluxMonitor.dmg','image':BASE+'/public/logo.png','screenshot':thumb},
            {'@type':'SoftwareApplication','@id':BASE+'/#flux-remote','name':'Flux Remote','operatingSystem':'iOS, Android','applicationCategory':'UtilitiesApplication','url':page_url+'#download','downloadUrl':['https://apps.apple.com/app/flux-remote/id6761290185','https://play.google.com/store/apps/details?id=com.ct106.flux_remote'],'softwareRequirements':'Flux Monitor running on a reachable Mac','screenshot':BASE+'/public/flux-remote-en.webp'},
        ]
        canonical+='    <script type="application/ld+json">'+json.dumps({'@context':'https://schema.org','@graph':graph},ensure_ascii=False).replace('<','\\u003c')+'</script>\n'
    s=s.replace('</head>',canonical+'</head>',1)
    locale_script=(ROOT/'_website/homepage-language.js').read_text()
    s=s.replace('</head>', '<style>'+ (ROOT/'_website/homepage-language.css').read_text()+'</style>\n</head>',1)
    locale_script=locale_script.replace('__PATHS__',json.dumps({l:v[2] for l,v in LANGS.items()})).replace('__DEFAULT__',DEFAULT).replace('__STORAGE_KEY__','flux-lang' if FLUX else 'lang')
    s=s.replace('</head>', '<script id="homepage-language">\n'+locale_script+'</script>\n</head>',1)
    s=re.sub(r'<p><a href="/guides/[^"]+">[^<]*</a>[^\n]*</p>', '', s)
    return '\n'.join(l.rstrip() for l in normalize(s).splitlines()).rstrip()+'\n'

def sitemap():
    f=ROOT/'sitemap.xml'
    txt=f.read_text()
    for locale in LANGS:
        if locale==DEFAULT: continue
        path=canonical_path(locale)
        row=f'  <url><loc>{BASE+path}</loc></url>\n'
        if row not in txt:
            target=f'  <url><loc>{BASE}/</loc></url>\n'
            assert target in txt
            txt=txt.replace(target,target+row,1)
    return txt

def main():
    parser=ArgumentParser(); parser.add_argument('--check',action='store_true'); args=parser.parse_args()
    files={ROOT/'index.html':render(DEFAULT,'/'),ROOT/'sitemap.xml':sitemap()}
    for loc,(_,_,p) in LANGS.items():
        files[ROOT/p.lstrip('/')/'index.html']=render(loc,p)
    for f,s in files.items():
        if args.check:
            if not f.is_file() or f.read_text()!=s: raise SystemExit(f'Stale generated file: {f.relative_to(ROOT)}')
        else:
            f.parent.mkdir(parents=True,exist_ok=True); f.write_text(s)
    print(f'{HOST}: generated pages are synchronized')
if __name__=='__main__':main()
