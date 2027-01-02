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

# Concise localized share copy, separate from search titles and descriptions.
SHARE_COPY={'en': ('Flux Monitor – Mac monitoring and remote control', 'Monitor CPU, memory, processes, Docker and Nginx on your Mac. Connect from iPhone or Android with Flux Remote.'), 'zh': ('浮光面板 - Mac 监控与远程管理', '查看 Mac 系统状态，管理进程、端口、防火墙、Docker 和 Nginx，也可通过手机远程连接。'), 'zh-hant': ('浮光面板 - Mac 監控與遠端管理', '查看 Mac 系統狀態，管理連接埠、防火牆、日誌、Docker 和 Nginx，也可透過手機連線。'), 'ja': ('Flux Monitor – Mac の監視・遠隔管理', 'Mac のシステム状態、ポート、ログ、Docker、Nginx などを確認。Flux Remote でモバイルからも管理。'), 'ko': ('Flux Monitor – Mac 모니터링 및 원격 관리', 'Mac 상태, 포트, 방화벽, 로그, Docker, Nginx를 확인하고 Flux Remote로 모바일에서 관리하세요.'), 'de': ('Flux Monitor – Mac überwachen und verwalten', 'Systemstatus, Ports, Firewall, Logs, Docker und Nginx im Web-Dashboard prüfen. Mobiler Zugriff mit Flux Remote.'), 'fr': ('Flux Monitor – Surveillance et gestion du Mac', 'Surveillez le Mac, les ports, le pare-feu, Docker et Nginx. Accédez au Mac depuis votre mobile avec Flux Remote.'), 'es': ('Flux Monitor – Supervisa y gestiona tu Mac', 'Consulta el estado del Mac, puertos, cortafuegos, Docker y Nginx. Accede desde el móvil con Flux Remote.'), 'it': ('Flux Monitor – Monitora e gestisci il Mac', 'Controlla lo stato del Mac, porte, firewall, Docker e Nginx. Accedi da smartphone con Flux Remote.')}
SHARE_ALT={'en': '{brand} app icon', 'zh': '{brand} 应用图标', 'zh-hant': '{brand} App 圖示', 'ja': '{brand} のアプリアイコン', 'ko': '{brand} 앱 아이콘', 'de': '{brand} App-Symbol', 'es': 'Icono de la app {brand}', 'fr': 'Icône de l’application {brand}', 'it': 'Icona dell’app {brand}'}
SHARE_BRAND=('Flux Monitor', '浮光面板', '浮光面板')

def share_icon_alt(loc):
    brand=SHARE_BRAND[1 if loc=="zh" else 2 if loc=="zh-hant" else 0]
    return SHARE_ALT[loc].format(brand=brand)


def canonical_path(loc):
    return '/' if loc==DEFAULT else LANGS[loc][2]
def guides_path(loc):
    return '/guides/'+('zh-hans' if loc=='zh' else loc)+'/'

def menu(loc,cls):
    items=''.join(f'<li><a href="{v[2]}" hreflang="{v[0]}" lang="{v[0]}" data-homepage-language="{l}"'
                  +(' aria-current="true"' if l==loc else '')+f'>{v[1]}</a></li>' for l,v in LANGS.items())
    return (f'<details class="site-language"><summary class="{cls}" aria-label="{LABELS[loc]}: {LANGS[loc][1]}">'
            f'<svg class="language-globe" aria-hidden="true" focusable="false" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg> {LANGS[loc][1]}</summary><ul>{items}</ul></details>')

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

# Localized gallery controls. Thumbnails link to the original JPEG without JS;
# the browser enhancement turns them into direct selectors for the large preview.
GALLERY_COPY={
 'en':('View all 9 screenshots','Flux Monitor screenshots','Screenshot','Previous','Next'),
 'zh':('查看全部 9 张截图','浮光面板截图','截图','上一张','下一张'),
 'zh-hant':('查看全部 9 張截圖','浮光面板截圖','截圖','上一張','下一張'),
 'de':('Alle 9 Screenshots ansehen','Flux Monitor – Screenshots','Screenshot','Zurück','Weiter'),
 'es':('Ver las 9 capturas','Capturas de Flux Monitor','Captura','Anterior','Siguiente'),
 'fr':('Voir les 9 captures','Captures de Flux Monitor','Capture','Précédente','Suivante'),
 'it':('Vedi tutte le 9 schermate','Schermate di Flux Monitor','Schermata','Precedente','Successiva'),
 'ja':('9 枚のスクリーンショットを見る','Flux Monitor のスクリーンショット','スクリーンショット','前へ','次へ'),
 'ko':('스크린샷 9장 모두 보기','Flux Monitor 스크린샷','스크린샷','이전','다음')
}
GALLERY_NAMES={
 'en':('Overview','Processes','Ports','Logs','Config','Services','Docker','Nginx','Terminal'),
 'zh':('系统概览','进程管理','端口管理','日志分析','配置管理','自启服务','Docker','Nginx','终端'),
 'zh-hant':('系統概覽','程序管理','連接埠管理','日誌分析','設定管理','自啟服務','Docker','Nginx','終端'),
 'de':('Übersicht','Prozesse','Ports','Protokolle','Konfiguration','Dienste','Docker','Nginx','Terminal'),
 'es':('Resumen','Procesos','Puertos','Registros','Configuración','Servicios','Docker','Nginx','Terminal'),
 'fr':('Aperçu','Processus','Ports','Journaux','Configuration','Services','Docker','Nginx','Terminal'),
 'it':('Panoramica','Processi','Porte','Log','Configurazione','Servizi','Docker','Nginx','Terminale'),
 'ja':('概要','プロセス','ポート','ログ','設定','サービス','Docker','Nginx','ターミナル'),
 'ko':('개요','프로세스','포트','로그','설정','서비스','Docker','Nginx','터미널')
}
def flux_gallery(s,loc):
    link,title,label,prev,nxt=GALLERY_COPY[loc]
    lang='zh' if loc in ('zh','zh-hant') else 'en'
    thumbnails=[]
    names=GALLERY_NAMES[loc]
    for n in range(1,10):
        path=f'/screenshots/{lang}/{n:06d}'
        # Traditional Chinese uses the existing Chinese screenshots, not invented images.
        thumbnails.append(f'<a class="gallery-thumb" href="{path}.jpg" aria-label="{escape(names[n-1])} — {escape(label)} {n} / 9"'+(' aria-current="true"' if n==1 else '')+f'><img src="{path}.webp" alt="" width="144" height="80" loading="lazy" decoding="async"><span>{escape(names[n-1])}</span></a>')
    if loc=='zh-hant':
        s=s.replace('/screenshots/en/','/screenshots/zh/')
    s=s.replace('<!-- GALLERY_HERO_LINK -->',f'<a class="gallery-hero-link" href="#screenshots">{escape(link)} <span aria-hidden="true">↓</span></a>')
    s=s.replace('<!-- GALLERY_TOOLBAR -->',f'<div class="gallery-toolbar"><h3>{escape(title)}</h3><span id="gallery-status" aria-live="polite" aria-atomic="true">1 / 9</span></div>')
    s=s.replace('<!-- GALLERY_THUMBNAILS -->','\n                        '.join(thumbnails))
    s=s.replace('id="showcase-prev" aria-label="Previous"',f'id="showcase-prev" aria-label="{escape(prev)}"')
    s=s.replace('id="showcase-next" aria-label="Next"',f'id="showcase-next" aria-label="{escape(nxt)}"')
    # Keep labels honest for all locales, including ones using English UI screenshots.
    count=0
    def alt(m):
        nonlocal count
        count+=1
        return m[1]+escape(f'{names[count-1]} — {title} {count} / 9')+m[2]
    s=re.sub(r'(<a href="/screenshots/[^"]+\.jpg"><img src="/screenshots/[^"]+\.webp" alt=")[^"]+(")',alt,s)
    assert count==9,(loc,count)
    return s

def render(loc,path):
    s,t,d=(flux_page if FLUX else noti_page)(loc)
    if FLUX:
        from blog_content import POST
        blog_url='/blog/'+('zh-hans' if loc=='zh' else loc)+'/'
        anchor=rf'(<a href="{guides_path(loc)}" class="nav-link guides-nav">[^<]*</a>)'
        s,count=re.subn(anchor,lambda m:m[0]+'\n            <a href="'+blog_url+'" class="nav-link guides-nav">'+escape(POST[loc][0])+'</a>',s,count=1)
        assert count==1,loc
        s=flux_gallery(s,loc)
        # Official localized artwork. Keep the fallback language explicit.
        badges={
            'zh': ('zh-cn','在 App Store 下载','在 Google Play 下载'),
            'zh-hant': ('zh-tw','在 App Store 下載','在 Google Play 下載'),
            'de': ('de','Laden im App Store','Jetzt bei Google Play'),
            'es': ('es','Descargar en el App Store','Disponible en Google Play'),
            'fr': ('fr','Télécharger dans l’App Store','Disponible sur Google Play'),
            'it': ('it','Scarica su App Store','Disponibile su Google Play'),
            'ja': ('ja','App Storeからダウンロード','Google Playで手に入れよう'),
            'ko': ('ko','App Store에서 다운로드','Google Play에서 다운로드'),
        }
        if loc in badges:
            code,apple_alt,play_alt=badges[loc]
            # New assets use a versioned URL to avoid cached 404 responses.
            version='' if loc in ('zh','zh-hant') else '?v=20261231-locale'
            s,napple=re.subn(r'<img src="public/app-store-badge-(?:en|zh)\.svg" alt="[^"]+">',f'<img src="public/app-store-badge-{code}.svg{version}" alt="{apple_alt}">',s)
            s,nplay=re.subn(r'<img src="public/en-play-badge\.png" alt="[^"]+">',f'<img src="public/google-play-{code}.png{version}" alt="{play_alt}">',s)
            assert napple==nplay==2,(loc,napple,nplay)
    s=re.sub(r'(<html\s+lang=")[^"]+(")',rf'\g<1>{LANGS[loc][0]}\2',s,count=1)
    s=re.sub(r'<title>.*?</title>','<title>'+escape(t)+'</title>',s,count=1,flags=re.S)
    s=re.sub(r'<meta name="description"\s+content="[^"]*">',f'<meta name="description" content="{escape(d,quote=True)}">',s,count=1)
    canonical=f'    <link rel="canonical" href="{BASE+canonical_path(loc)}">\n'
    alternates=[(v[0],canonical_path(l)) for l,v in LANGS.items()]+[('x-default','/')]
    canonical+=''.join(f'    <link rel="alternate" hreflang="{l}" href="{BASE+p}">\n' for l,p in alternates)
    if FLUX:
        page_url=BASE+canonical_path(loc)
        thumb=BASE+'/public/share-app-icon.png'
        screenshot=BASE+'/public/flux-share.jpg'
        share_title,share_description=SHARE_COPY[loc]
        alt=share_icon_alt(loc)
        language=LANGS[loc][0]
        og_locale={'en':'en_US','zh':'zh_CN','zh-hant':'zh_TW','de':'de_DE','es':'es_ES','fr':'fr_FR','it':'it_IT','ja':'ja_JP','ko':'ko_KR'}[loc]
        tags={'og:type':'website','og:site_name':'Flux Monitor','og:title':share_title,'og:description':share_description,'og:url':page_url,'og:image':thumb,'og:image:secure_url':thumb,'og:image:type':'image/png','og:image:width':'512','og:image:height':'512','og:image:alt':alt,'og:locale':og_locale}
        canonical+=''.join(f'    <meta property="{key}" content="{escape(value,quote=True)}">\n' for key,value in tags.items())
        tags={'twitter:card':'summary','twitter:title':share_title,'twitter:description':share_description,'twitter:image':thumb,'twitter:image:alt':alt}
        canonical+=''.join(f'    <meta name="{key}" content="{escape(value,quote=True)}">\n' for key,value in tags.items())
        canonical+=f'    <link rel="image_src" href="{thumb}">\n'
        graph=[
            {'@type':'WebPage','@id':page_url+'#page','url':page_url,'name':t,'description':d,'inLanguage':language,'mainEntity':[{'@id':BASE+'/#flux-monitor'},{'@id':BASE+'/#flux-remote'}]},
            {'@type':'SoftwareApplication','@id':BASE+'/#flux-monitor','name':'Flux Monitor','operatingSystem':'macOS','applicationCategory':'UtilitiesApplication','url':page_url,'downloadUrl':'https://github.com/chentao1006/FluxMonitor/releases/latest/download/FluxMonitor.dmg','image':thumb,'screenshot':screenshot},
            {'@type':'SoftwareApplication','@id':BASE+'/#flux-remote','name':'Flux Remote','operatingSystem':'iOS, Android','applicationCategory':'UtilitiesApplication','url':page_url+'#download','downloadUrl':['https://apps.apple.com/app/flux-remote/id6761290185','https://play.google.com/store/apps/details?id=com.ct106.flux_remote'],'softwareRequirements':'Flux Monitor running on a reachable Mac','screenshot':BASE+'/public/flux-remote-en.webp'},
        ]
        canonical+='    <script type="application/ld+json">'+json.dumps({'@context':'https://schema.org','@graph':graph},ensure_ascii=False).replace('<','\\u003c')+'</script>\n'
    s=s.replace('</head>',canonical+'</head>',1)
    s=s.replace('</head>', '<link rel="stylesheet" href="/language-menu.css?v=20261231"><script src="/language-menu.js?v=20261231b" defer></script>\n</head>', 1)
    locale_script=(ROOT/'_website/homepage-language.js').read_text()
    s=s.replace('</head>', '<style>'+ (ROOT/'_website/homepage-language.css').read_text()+'</style>\n</head>',1)
    locale_script=locale_script.replace('__PATHS__',json.dumps({l:v[2] for l,v in LANGS.items()})).replace('__DEFAULT__',DEFAULT).replace('__STORAGE_KEY__','flux-user-language-v2' if FLUX else 'lang')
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
    if FLUX:
        from blog_content import ARTICLES
        for locale in LANGS:
            for slug in ('',*(a[0]+'/' for a in ARTICLES if locale in a[2])):
                url=BASE+'/blog/'+('zh-hans' if locale=='zh' else locale)+'/'+slug
                row=f'  <url><loc>{url}</loc></url>'
                if row not in txt: txt=txt.replace('</urlset>',row+'\n</urlset>')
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
